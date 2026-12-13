// The session signer against a real chain: a local gnodev (chain-id dev)
// with the world realm deployed. A "local master" (keySigner) plays Adena's
// part: it signs /auth.m_create_session itself, through the same
// MasterSigner interface as the Adena adapter. Throwaway keys only; test1
// is gnodev's well-known genesis account and only funds them.

import { GnoJSONRPCProvider, GnoWallet } from "@gnolang/gno-js-client";
import { TransactionEndpoint } from "@gnolang/tm2-js-client";
import { beforeAll, describe, expect, inject, it } from "vitest";

import {
  WarrenTxError, adenaSigner, callMessage, createRpc, feeFor, fromBase64, gasWantedFor, grantMessage, keySigner,
  newSessionKey, parseGnoResults, revokeMessage, sessionSigner, signTx, simulateUnsigned, toBase64,
  type AdenaLike, type AdenaResponse, type KeyPair, type MasterSigner, type Rpc,
} from "../../src/index.ts";
import { decodeTx } from "../helpers.ts";

const WORLD = "gno.land/r/nym-warren001/world/v1";
const TEST1 = "source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast";

const url = inject("rpcUrl");
const rpc: Rpc = createRpc(url, { retryDelaysMs: [500, 1000] });
let chainId = "";
let funder: GnoWallet;

async function fund(address: string, ugnot: number): Promise<void> {
  await funder.transferFunds(address, new Map([["ugnot", ugnot]]), TransactionEndpoint.BROADCAST_TX_COMMIT, { gas_wanted: 5_000_000n, gas_fee: "5000ugnot" });
}

async function rawJson(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return await res.json() as Record<string, unknown>;
}

/** The signed tx as the chain stored it. */
async function storedTx(hash: string): Promise<ReturnType<typeof decodeTx>> {
  const body = await rawJson("tx", { hash });
  const tx = (body["result"] as { tx?: string } | undefined)?.tx;
  if (typeof tx !== "string") throw new Error(`tx ${hash} not found`);
  return decodeTx(fromBase64(tx));
}

/** A world read (vm/qeval), as the string it returns. */
async function qeval(expr: string): Promise<string> {
  const { data } = await rpc.abciQuery("vm/qeval", new TextEncoder().encode(`${WORLD}.${expr}`));
  return parseGnoResults(data)[0] ?? "";
}

async function chainNow(): Promise<number> {
  return (await rpc.status()).time;
}

async function failure(p: Promise<unknown>): Promise<WarrenTxError> {
  const e = await p.then(() => null, (x: unknown) => x);
  if (!(e instanceof WarrenTxError)) throw new Error(`expected a WarrenTxError, got ${String(e)}`);
  return e;
}

/** A funded master that has joined the world as `name`. */
async function joinedMaster(name: string, ugnot = 50_000_000): Promise<{ key: KeyPair; master: MasterSigner }> {
  const key = newSessionKey();
  await fund(key.address, ugnot);
  const master = keySigner(rpc, chainId, key);
  await master.send([callMessage(key.address, WORLD, "Join", [name])], "warren: join");
  return { key, master };
}

async function grant(master: MasterSigner, sess: KeyPair, over: { spendLimitUgnot?: bigint; expiresAt?: number } = {}): Promise<void> {
  await master.send([grantMessage({
    master: master.address, sessionPub: sess.pub, worldPath: WORLD,
    spendLimitUgnot: over.spendLimitUgnot ?? 5_000_000n, spendPeriodSec: 86_400, expiresAt: over.expiresAt ?? (await chainNow()) + 7 * 86_400,
  })], "warren: grant a play session");
}

/** A tx signed by hand with the session key (bypasses the signer's own checks: the chain must refuse it). */
async function rawSessionTx(master: string, sess: KeyPair, path: string, feeUgnot: bigint): Promise<Uint8Array> {
  const s = await rpc.session(master, sess.address);
  if (!s) throw new Error("no session");
  return signTx(
    { msgs: [callMessage(master, path, "Do", ["look"])], gasWanted: feeUgnot * 1000n, feeUgnot, memo: "" },
    sess, { chainId, accountNumber: s.accountNumber, sequence: s.sequence }, sess.address,
  );
}

const name = (): string => `it${String(Math.floor(Math.random() * 1e9))}`;

beforeAll(async () => {
  chainId = (await rpc.status()).chainId;
  expect(chainId).toBe("dev");
  funder = await GnoWallet.fromMnemonic(TEST1);
  funder.connect(await GnoJSONRPCProvider.create(url));
});

describe("a session granted by a local master", () => {
  let key: KeyPair;
  let master: MasterSigner;
  const sess = newSessionKey();
  const player = name();

  it("joins and grants in one transaction (one approval)", async () => {
    key = newSessionKey();
    await fund(key.address, 50_000_000);
    master = keySigner(rpc, chainId, key);
    const expiresAt = (await chainNow()) + 7 * 86_400;
    const msgs = [
      callMessage(key.address, WORLD, "Join", [player]),
      grantMessage({ master: key.address, sessionPub: sess.pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt }),
    ];
    const preview = await master.simulate(msgs);
    const out = await master.send(msgs, "warren: join and grant a play session");
    expect(out.returns[0]).toContain(player);
    expect(out.depositUgnot).toBe(preview.depositUgnot);
    const tx = await storedTx(out.hash);
    expect(tx.typeUrls).toEqual(["/vm.m_call", "/auth.m_create_session"]);
    expect(tx.sessionAddr).toBe("");

    const s = await rpc.session(key.address, sess.address);
    expect(s).toMatchObject({ master: key.address, spendLimit: 5_000_000n, spendPeriod: 86_400, expiresAt, allowPaths: [`vm/exec:${WORLD}`] });
  });

  it("plays: Do signed by the session key, with the master as the caller", async () => {
    const ss = sessionSigner(rpc, chainId, key.address, WORLD, sess);
    const before = await rpc.session(key.address, sess.address);
    const sim = await ss.simulate("Do", ["look"]);
    const out = await ss.send("Do", ["look"], sim);
    expect(out.returns[0]).toMatch(/== The Threshold ==/u);

    // Simulate, then gas = ceil(used × 1.2) + 500k, fee at the chain's price, max_deposit always set.
    const tx = await storedTx(out.hash);
    expect(tx.gasWanted).toBe(gasWantedFor(sim.gasUsed));
    expect(tx.gasFee).toBe(`${feeFor(tx.gasWanted, await rpc.gasPrice()).toString()}ugnot`);
    expect(tx.sessionAddr).toBe(sess.address);
    expect(tx.pub).toEqual(sess.pub);
    expect(tx.calls[0]).toMatchObject({ caller: key.address, pkg_path: WORLD, func: "Do", max_deposit: "500000ugnot", send: "" });

    // The world saw the master: the command counts on the master's player; the session key is nobody.
    const p = JSON.parse(await qeval(`PlayerJSON("${key.address}")`)) as { name: string; address: string; commands: number };
    expect(p).toMatchObject({ name: player, address: key.address, commands: 1 });
    expect(await qeval(`PlayerJSON("${sess.address}")`)).toBe("null");

    // The fee and the deposit count against the session's allowance.
    const after = await rpc.session(key.address, sess.address);
    expect((after?.spendUsed ?? 0n) - (before?.spendUsed ?? 0n)).toBe((out.feeUgnot ?? 0n) + out.depositUgnot);

    const said = await ss.send("Do", ["'hello from the session"], await ss.simulate("Do", ["'hello from the session"]));
    expect(said.returns[0]).toMatch(/hello from the session/u);
  });

  it("a simulation request is not a transaction anyone could broadcast (WS-2)", async () => {
    // Capture what the signer sends to .app/simulate, then try to broadcast it as an observer would.
    const seen: Uint8Array[] = [];
    const spy: Rpc = { ...rpc, simulate: (b) => { seen.push(b); return rpc.simulate(b); } };
    const ss = sessionSigner(spy, chainId, key.address, WORLD, sess);
    const sim = await ss.simulate("Do", ["'leaked once?"]);
    expect(sim.gasUsed).toBeGreaterThan(0n);
    const probe = seen.at(0);
    if (!probe) throw new Error("no simulation captured");
    expect(decodeTx(probe).signature).toHaveLength(0);
    const e = await failure(rpc.broadcastCommit(probe));
    expect(e.code).toBe("sequence"); // UnauthorizedError: signature verification failed
    const room = JSON.parse(await qeval('RoomJSON("threshold")')) as { log: { text: string }[] };
    expect(room.log.some((l) => l.text.includes("leaked once"))).toBe(false);
  });

  it("master-only verbs refuse the session key", async () => {
    const ss = sessionSigner(rpc, chainId, key.address, WORLD, sess);
    const e = await failure(ss.simulate("Join", ["someone"]));
    expect(e).toMatchObject({ code: "world-refusal", action: "sign-master", message: "a session key cannot do this; sign with your main key" });
  });

  it("allow-path: the session cannot call any other realm", async () => {
    const elsewhere = "gno.land/r/nym-warren001/elsewhere/v1";
    const e = await failure(sessionSigner(rpc, chainId, key.address, elsewhere, sess).simulate("Do", ["look"]));
    expect(e).toMatchObject({ code: "not-allowed", action: "sign-master", message: "Your session only works for the Warren world." });
    // Signed by hand and broadcast, the chain refuses it before it runs.
    const direct = await failure(rpc.broadcastCommit(await rawSessionTx(key.address, sess, elsewhere, 20_000n)));
    expect(direct.code).toBe("not-allowed");
    expect(direct.hash).toBeNull();
  });

  it("finds its footing again when another tab used the sequence", async () => {
    const a = sessionSigner(rpc, chainId, key.address, WORLD, sess);
    const b = sessionSigner(rpc, chainId, key.address, WORLD, sess);
    await b.info();
    await a.send("Do", ["look"], await a.simulate("Do", ["look"]));
    const out = await b.send("Do", ["look"], { gasUsed: 12_000_000n, events: [], depositUgnot: 0n });
    expect(out.returns[0]).toMatch(/Threshold/u);
  });

  it("retries once with more gas after running out in a block", async () => {
    const ss = sessionSigner(rpc, chainId, key.address, WORLD, sess);
    const out = await ss.send("Do", ["look"], { gasUsed: 100_000n, events: [], depositUgnot: 0n });
    expect(out.returns[0]).toMatch(/Threshold/u);
    expect(out.gasWanted).toBeGreaterThan(2_000_000n);
  });

  it("revoke: the session is gone and says so", async () => {
    const ss = sessionSigner(rpc, chainId, key.address, WORLD, sess);
    await ss.info();
    await master.send([revokeMessage(key.address, sess.pub)], "warren: end the play session");
    expect(await rpc.session(key.address, sess.address)).toBeNull();
    const e = await failure(ss.simulate("Do", ["look"]));
    expect(e).toMatchObject({ code: "session-missing", action: "renew" });
    expect((await failure(sessionSigner(rpc, chainId, key.address, WORLD, sess).info())).code).toBe("session-missing");
  });
});

describe("limits", () => {
  it("spend limit: refuses once the allowance can't pay, and so does the chain", async () => {
    const { master, key } = await joinedMaster(name());
    const sess = newSessionKey();
    await grant(master, sess, { spendLimitUgnot: 40_000n });
    const ss = sessionSigner(rpc, chainId, key.address, WORLD, sess);
    let refused: WarrenTxError | null = null;
    for (let i = 0; i < 8 && !refused; i++) {
      try {
        await ss.send("Do", ["look"], await ss.simulate("Do", ["look"]));
      } catch (e) {
        if (!(e instanceof WarrenTxError)) throw e;
        refused = e;
      }
    }
    expect(refused?.code).toBe("spend-limit");
    expect(refused?.action).toBe("raise");
    const s = await rpc.session(key.address, sess.address);
    expect(s?.spendUsed).toBeLessThanOrEqual(40_000n);

    const direct = await failure(rpc.broadcastCommit(await rawSessionTx(key.address, sess, WORLD, 50_000n)));
    expect(direct).toMatchObject({ code: "spend-limit", ugnot: 40_000n, message: "Today's allowance is used up (0.04 GNOT)." });
  });

  it("expiry: an expired session is refused, locally and by the chain", async () => {
    const { master, key } = await joinedMaster(name());
    const sess = newSessionKey();
    const expiresAt = (await chainNow()) + 5;
    await grant(master, sess, { expiresAt });
    while ((await chainNow()) <= expiresAt) await new Promise((r) => setTimeout(r, 500));
    const e = await failure(sessionSigner(rpc, chainId, key.address, WORLD, sess).simulate("Do", ["look"]));
    expect(e).toMatchObject({ code: "session-expired", action: "renew", message: "Your play session expired." });
    const direct = await failure(rpc.broadcastCommit(await rawSessionTx(key.address, sess, WORLD, 20_000n)));
    expect(direct.code).toBe("session-expired");
  });

  it("a grant that would expire before it starts", async () => {
    const { master } = await joinedMaster(name());
    const sess = newSessionKey();
    const e = await failure(grant(master, sess, { expiresAt: (await chainNow()) - 60 }));
    expect(e.code).toBe("session-expired");
  });

  it("at most 16 sessions per account", async () => {
    const key = newSessionKey();
    await fund(key.address, 80_000_000);
    const master = keySigner(rpc, chainId, key);
    const expiresAt = (await chainNow()) + 86_400;
    const grants = Array.from({ length: 16 }, () => grantMessage({
      master: key.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 1_000_000n, spendPeriodSec: 0, expiresAt,
    }));
    await master.send(grants, "warren: sixteen sessions");
    expect(await rpc.sessions(key.address)).toHaveLength(16);
    const e = await failure(grant(master, newSessionKey()));
    expect(e).toMatchObject({ code: "too-many-sessions", action: "revoke-old" });
  });

  it("an account with no GNOT is told where to get some", async () => {
    const key = newSessionKey();
    const e = await failure(keySigner(rpc, chainId, key).send([callMessage(key.address, WORLD, "Join", [name()])], ""));
    expect(e).toMatchObject({ code: "insufficient-funds", action: "faucet" });
  });
});

describe("through the Adena-shaped adapter", () => {
  /**
   * Stands in for window.adena as v1.23.0 behaves: signs with the selected
   * account, broadcasts with broadcast_tx_sync, answers with the hash (here
   * in uppercase hex, as tm2-js-client 4.x reports it).
   */
  function localAdena(key: KeyPair, decline = false): AdenaLike & { calls: number } {
    const inner = keySigner(rpc, chainId, key);
    const mock = {
      calls: 0,
      async DoContract(params: Parameters<AdenaLike["DoContract"]>[0]): Promise<AdenaResponse> {
        mock.calls++;
        if (decline) return { code: 4000, status: "failure", type: "TRANSACTION_REJECTED", message: "The transaction has been rejected by the user." };
        const sim = await inner.simulate(params.messages);
        const acct = await rpc.account(key.address);
        if (!acct) throw new Error("no account");
        const gasWanted = gasWantedFor(sim.gasUsed);
        const bytes = signTx({ msgs: params.messages, gasWanted, feeUgnot: feeFor(gasWanted, await rpc.gasPrice()), memo: params.memo ?? "" }, key, { chainId, ...acct });
        const body = await rawJson("broadcast_tx_sync", { tx: toBase64(bytes) });
        const r = body["result"] as { hash: string; error: unknown; log: string };
        if (r.error) return { code: 4001, status: "failure", type: "TRANSACTION_FAILED", message: "", data: { hash: r.hash, error: "Error: unknown error", log: r.log } };
        const hex = Array.from(fromBase64(r.hash), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
        return { code: 0, status: "success", type: "TRANSACTION_SUCCESS", message: "Transaction has been successfully executed.", data: { hash: hex } };
      },
    };
    return mock;
  }

  it("grants with one approval, then the session plays without any", async () => {
    const key = newSessionKey();
    await fund(key.address, 50_000_000);
    const a = localAdena(key);
    const master = adenaSigner(a, { rpc, chainId, rpcUrl: url, address: key.address, pubKeyB64: toBase64(key.pub), pollMs: 300 });
    const sess = newSessionKey();
    const player = name();
    const msgs = [
      callMessage(key.address, WORLD, "Join", [player]),
      grantMessage({ master: key.address, sessionPub: sess.pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt: (await chainNow()) + 86_400 }),
    ];
    const preview = await master.simulate(msgs);
    expect(preview.depositUgnot).toBeGreaterThan(0n);
    const joined = await master.send(msgs, "warren: join and grant a play session");
    expect(joined.returns[0]).toContain(player);
    expect(a.calls).toBe(1);

    const ss = sessionSigner(rpc, chainId, key.address, WORLD, sess);
    for (const cmd of ["look", "'hi", "look"]) await ss.send("Do", [cmd], await ss.simulate("Do", [cmd]));
    expect(a.calls).toBe(1);
    expect(JSON.parse(await qeval(`PlayerJSON("${key.address}")`))).toMatchObject({ commands: 3 });
  });

  it("a declined approval is `rejected`", async () => {
    const key = newSessionKey();
    await fund(key.address, 10_000_000);
    const declined = adenaSigner(localAdena(key, true), { rpc, chainId, rpcUrl: url, address: key.address });
    expect((await failure(declined.send([callMessage(key.address, WORLD, "Join", [name()])], ""))).code).toBe("rejected");
  });

  it("previews a master's Join + grant from its public key before it has ever signed", async () => {
    const key = newSessionKey();
    await fund(key.address, 10_000_000);
    expect((await rpc.account(key.address))?.pubKeyB64).toBeNull();
    const msgs = [
      callMessage(key.address, WORLD, "Join", [name()]),
      grantMessage({ master: key.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt: (await chainNow()) + 86_400 }),
    ];
    const blind = await simulateUnsigned(rpc, msgs, toBase64(key.pub));
    const signed = await keySigner(rpc, chainId, key).simulate(msgs);
    expect(blind.depositUgnot).toBe(signed.depositUgnot);
    expect(Number(blind.gasUsed)).toBeGreaterThan(Number(signed.gasUsed) * 0.9);
    expect(Number(blind.gasUsed)).toBeLessThan(Number(signed.gasUsed) * 1.1);
  });
});
