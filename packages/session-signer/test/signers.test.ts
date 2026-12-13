import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_GAS_PRICE, WarrenTxError, addPackageMessage, callMessage, gasWantedFor, grantMessage, keySigner, newSessionKey, retryGasFor,
  sessionSigner, simulateUnsigned, toBase64, type KeyPair, type Rpc,
} from "../src/index.ts";
import type { SessionInfo, Simulation } from "../src/types.ts";
import { MASTER, WORLD, decodeTx, exchanges, fakeRpc, outcome, replayRpc, session, sim, verifies } from "./helpers.ts";

const NOW = 1_800_000_000;

/** A scripted chain: what the signer reads, and every tx it simulates or sends. */
function chain(key: KeyPair, over: Partial<Rpc> = {}, s: Partial<SessionInfo> = {}) {
  const state = { session: session({ address: key.address, ...s }) as SessionInfo | null };
  const sims: Uint8Array[] = [];
  const sent: Uint8Array[] = [];
  const simulate = vi.fn((b: Uint8Array): Promise<Simulation> => { sims.push(b); return Promise.resolve(sim(10_000_000n)); });
  const broadcastCommit = vi.fn((b: Uint8Array) => { sent.push(b); return Promise.resolve(outcome({ feeUgnot: null })); });
  const sessionRead = vi.fn(() => Promise.resolve(state.session));
  const gasPrice = vi.fn(() => Promise.resolve(DEFAULT_GAS_PRICE));
  const rpc = fakeRpc({
    status: () => Promise.resolve({ chainId: "dev", height: 10, time: NOW }),
    session: sessionRead, gasPrice, simulate, broadcastCommit,
    ...over,
  });
  return { rpc, state, sims, sent, simulate, broadcastCommit, sessionRead, gasPrice };
}

const look = callMessage(MASTER, WORLD, "Do", ["look"]);

async function failure(p: Promise<unknown>): Promise<WarrenTxError> {
  const e = await p.then(() => null, (x: unknown) => x);
  if (!(e instanceof WarrenTxError)) throw new Error(`expected a WarrenTxError, got ${String(e)}`);
  return e;
}

describe("sessionSigner", () => {
  it("replays a recorded look end to end", async () => {
    const k = newSessionKey();
    const rpc = replayRpc([...exchanges("simulate-look"), ...exchanges("send-look")]);
    const ss = sessionSigner(rpc, "dev", MASTER, WORLD, k);
    const s = await ss.simulate("Do", ["look"]);
    const out = await ss.send("Do", ["look"], s);
    expect(out.returns[0]).toMatch(/^== The Threshold ==/u);
  });

  it("signs as the session for the master, sized from the simulation", async () => {
    const k = newSessionKey();
    const c = chain(k, {}, { accountNumber: "61", sequence: "4" });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k, { memo: "warren" });
    const s = await ss.simulate("Do", ["look"]);
    await ss.send("Do", ["look"], s);
    const probe = decodeTx(c.sims[0] ?? new Uint8Array());
    expect(probe.gasWanted).toBe(80_000_000n);
    const d = decodeTx(c.sent[0] ?? new Uint8Array());
    expect(d.gasWanted).toBe(gasWantedFor(10_000_000n));
    expect(d.gasWanted).toBe(12_500_000n);
    expect(d.gasFee).toBe("12500ugnot");
    expect(d.sessionAddr).toBe(k.address);
    expect(d.memo).toBe("warren");
    expect(d.calls[0]).toMatchObject({ caller: MASTER, pkg_path: WORLD, func: "Do", args: ["look"], max_deposit: "500000ugnot", send: "" });
    expect(verifies(c.sent[0] ?? new Uint8Array(), [look], { chainId: "dev", accountNumber: "61", sequence: "4" })).toBe(true);
  });

  it("keeps sequences in order when commands overlap", async () => {
    const k = newSessionKey();
    const c = chain(k);
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    await Promise.all([ss.send("Do", ["look"], sim(1_000_000n)), ss.send("Do", ["look"], sim(1_000_000n)), ss.send("Do", ["look"], sim(1_000_000n))]);
    const seqs = c.sent.map((b) => ["0", "1", "2"].find((q) => verifies(b, [look], { chainId: "dev", accountNumber: "61", sequence: q })));
    expect(seqs).toEqual(["0", "1", "2"]);
    expect(c.sessionRead).toHaveBeenCalledTimes(1);
  });

  it("resyncs and retries once on a stale sequence", async () => {
    const k = newSessionKey();
    const stale = new WarrenTxError({ code: "sequence", message: "stale" });
    const c = chain(k);
    c.broadcastCommit.mockImplementationOnce((b) => { c.sent.push(b); return Promise.reject(stale); });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    await ss.info();
    c.state.session = session({ address: k.address, sequence: "9" });
    await ss.send("Do", ["look"], sim(1_000_000n));
    expect(c.sent).toHaveLength(2);
    expect(verifies(c.sent[1] ?? new Uint8Array(), [look], { chainId: "dev", accountNumber: "61", sequence: "9" })).toBe(true);
    // Twice stale: the error goes to the caller.
    c.broadcastCommit.mockImplementation(() => Promise.reject(stale));
    expect((await failure(ss.send("Do", ["look"], sim(1_000_000n)))).code).toBe("sequence");
  });

  it("after running out of gas in a block, re-simulates and retries with ×1.5", async () => {
    const k = newSessionKey();
    const oog = new WarrenTxError({ code: "out-of-gas", message: "oog" }).landed("h", 11);
    const c = chain(k);
    c.broadcastCommit.mockImplementationOnce((b) => { c.sent.push(b); return Promise.reject(oog); });
    c.simulate.mockImplementation((b) => { c.sims.push(b); return Promise.resolve(sim(3_000_000n)); });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    await ss.send("Do", ["look"], sim(2_000_000n));
    expect(c.sent.map((b) => decodeTx(b).gasWanted)).toEqual([gasWantedFor(2_000_000n), retryGasFor(3_000_000n)]);
    expect(retryGasFor(3_000_000n)).toBe(5_000_000n);
    // The failed tx used sequence 0; the retry signs with 1.
    expect(verifies(c.sent[1] ?? new Uint8Array(), [look], { chainId: "dev", accountNumber: "61", sequence: "1" })).toBe(true);
  });

  it("refetches the gas price after InsufficientFee", async () => {
    const k = newSessionKey();
    const c = chain(k);
    c.broadcastCommit.mockImplementationOnce(() => Promise.reject(new WarrenTxError({ code: "insufficient-fee", message: "fee" })));
    c.gasPrice.mockResolvedValueOnce(DEFAULT_GAS_PRICE).mockResolvedValueOnce({ gas: 1000n, amount: 2n });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    await ss.send("Do", ["look"], sim(1_000_000n));
    expect(c.gasPrice).toHaveBeenCalledTimes(2);
    expect(decodeTx(c.sent[0] ?? new Uint8Array()).gasFee).toBe("4000ugnot"); // 2M gas at 2 ugnot per 1000
  });

  it("refuses locally, after one reread, when the allowance cannot pay", async () => {
    const k = newSessionKey();
    const c = chain(k, {}, { spendLimit: 1_000_000n, spendUsed: 999_000n, spendReset: NOW - 10 });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    const e = await failure(ss.send("Do", ["look"], sim(1_000_000n)));
    expect(e).toMatchObject({ code: "spend-limit", action: "raise", ugnot: 1_000_000n, message: "Today's allowance is used up (1 GNOT)." });
    expect(c.broadcastCommit).not.toHaveBeenCalled();
    expect(c.sessionRead).toHaveBeenCalledTimes(2);
  });

  it("counts a deposit against the allowance, and a refilled period", async () => {
    const k = newSessionKey();
    const c = chain(k, {}, { spendLimit: 1_000_000n, spendUsed: 600_000n, spendReset: NOW - 10 });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    expect((await failure(ss.send("Do", ["dig"], sim(1_000_000n, 450_000n)))).code).toBe("spend-limit");
    // The period has passed: spend_used no longer counts.
    c.state.session = session({ address: k.address, spendLimit: 1_000_000n, spendUsed: 600_000n, spendReset: NOW - 86_400 });
    await ss.info(true);
    await ss.send("Do", ["dig"], sim(1_000_000n, 450_000n));
    expect(c.sent).toHaveLength(1);
  });

  it("tells a spend limit from a probe that the allowance capped", async () => {
    const k = newSessionKey();
    const oog = new WarrenTxError({ code: "out-of-gas", message: "oog" });
    const c = chain(k, {}, { spendLimit: 5_000n });
    c.simulate.mockImplementation(() => Promise.reject(oog));
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    const e = await failure(ss.simulate("Do", ["look"]));
    expect(e.code).toBe("spend-limit");
    expect(e.message).toMatch(/can't pay for this command/u);
    expect(decodeTx(c.simulate.mock.calls[0]?.[0] ?? new Uint8Array()).gasWanted).toBe(5_000_000n);
  });

  it("retries a simulation with a small probe when the probe's own fee hit the limit", async () => {
    const k = newSessionKey();
    const limit = new WarrenTxError({ code: "spend-limit", message: "limit" });
    const c = chain(k);
    c.simulate.mockImplementationOnce(() => Promise.reject(limit));
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    await ss.simulate("Do", ["look"]);
    expect(c.simulate.mock.calls.map(([b]) => decodeTx(b).gasWanted)).toEqual([80_000_000n, 20_000_000n]);
  });

  it("refuses an expired session before asking the chain", async () => {
    const k = newSessionKey();
    const c = chain(k, {}, { expiresAt: NOW - 1 });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    expect(await failure(ss.simulate("Do", ["look"]))).toMatchObject({ code: "session-expired", action: "renew" });
    expect(c.simulate).not.toHaveBeenCalled();
  });

  it("reports a revoked session, another master's session, and the wrong network", async () => {
    const k = newSessionKey();
    const c = chain(k);
    c.state.session = null;
    expect((await failure(sessionSigner(c.rpc, "dev", MASTER, WORLD, k).simulate("Do", ["look"]))).code).toBe("session-missing");
    c.state.session = session({ address: k.address, master: newSessionKey().address });
    expect((await failure(sessionSigner(c.rpc, "dev", MASTER, WORLD, k).info())).code).toBe("session-missing");
    c.state.session = session({ address: k.address });
    expect((await failure(sessionSigner(c.rpc, "staging", MASTER, WORLD, k).info())).code).toBe("not-connected");
  });

  it("after a lost answer finds the tx by hash, and does not resend", async () => {
    const k = newSessionKey();
    const c = chain(k, {
      txByHash: (h) => Promise.resolve(outcome({ hash: h })),
    });
    c.broadcastCommit.mockImplementationOnce((b) => { c.sent.push(b); return Promise.reject(new WarrenTxError({ code: "timeout", message: "t" })); });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k, { pollMs: 1, waitMs: 100 });
    await ss.send("Do", ["look"], sim(1_000_000n));
    await ss.send("Do", ["look"], sim(1_000_000n));
    expect(c.sent).toHaveLength(2);
    expect(verifies(c.sent[1] ?? new Uint8Array(), [look], { chainId: "dev", accountNumber: "61", sequence: "1" })).toBe(true);
  });

  it("refuses a public key that is not the private key's", () => {
    const k = newSessionKey();
    expect(() => sessionSigner(chain(k).rpc, "dev", MASTER, WORLD, { priv: k.priv, pub: newSessionKey().pub })).toThrow(RangeError);
  });
});

describe("keySigner", () => {
  function master(key: KeyPair, ugnot = 30_000_000n, over: Partial<Rpc> = {}) {
    const sent: Uint8Array[] = [];
    const simulate = vi.fn((_tx: Uint8Array): Promise<Simulation> => Promise.resolve(sim(11_000_000n)));
    const rpc = fakeRpc({
      account: (a) => Promise.resolve(a === key.address ? { address: a, accountNumber: "60", sequence: "3", ugnot, pubKeyB64: null } : null),
      gasPrice: () => Promise.resolve(DEFAULT_GAS_PRICE),
      simulate,
      broadcastCommit: (b) => { sent.push(b); return Promise.resolve(outcome()); },
      ...over,
    });
    return { rpc, sent, simulate };
  }

  it("replays a recorded Join + grant in one tx", async () => {
    const k = newSessionKey();
    const rpc = replayRpc(exchanges("master-join-and-grant"));
    const m = keySigner(rpc, "dev", k);
    const grant = grantMessage({ master: k.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt: NOW });
    const out = await m.send([callMessage(k.address, WORLD, "Join", ["mira"]), grant], "warren: join");
    expect(out.depositUgnot).toBeGreaterThan(0n);
    expect(out.feeUgnot).toBeGreaterThan(0n);
  });

  it("signs both messages in one tx with its own account", async () => {
    const k = newSessionKey();
    const c = master(k);
    const msgs = [
      callMessage(k.address, WORLD, "Join", ["mira"]),
      grantMessage({ master: k.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt: NOW }),
    ];
    await keySigner(c.rpc, "dev", k).send(msgs, "warren: join");
    const d = decodeTx(c.sent[0] ?? new Uint8Array());
    expect(d.typeUrls).toEqual(["/vm.m_call", "/auth.m_create_session"]);
    expect(d.gasWanted).toBe(gasWantedFor(11_000_000n));
    expect(d.sessionAddr).toBe("");
    expect(verifies(c.sent[0] ?? new Uint8Array(), msgs, { chainId: "dev", accountNumber: "60", sequence: "3" })).toBe(true);
  });

  it("refuses messages for another account", async () => {
    const k = newSessionKey();
    await expect(keySigner(master(k).rpc, "dev", k).send([look], "")).rejects.toThrow(RangeError);
    await expect(keySigner(master(k).rpc, "dev", k).send([], "")).rejects.toThrow(RangeError);
  });

  it("says when the account has no GNOT, or too little for the command", async () => {
    const k = newSessionKey();
    const none = master(newSessionKey());
    expect(await failure(keySigner(none.rpc, "dev", k).simulate([callMessage(k.address, WORLD, "Join", ["x"])]))).toMatchObject({ code: "insufficient-funds", action: "faucet" });
    const poor = master(k, 1_000n);
    poor.simulate.mockImplementation(() => Promise.reject(new WarrenTxError({ code: "out-of-gas", message: "oog" })));
    expect(await failure(keySigner(poor.rpc, "dev", k).simulate([callMessage(k.address, WORLD, "Join", ["x"])]))).toMatchObject({ code: "insufficient-funds" });
    expect(decodeTx(poor.simulate.mock.calls[0]?.[0] ?? new Uint8Array()).gasWanted).toBe(1_000_000n);
  });
});

describe("simulation requests can never be broadcast (WS-2)", () => {
  it("a session's simulation carries no signature, and does not verify for its sequence", async () => {
    const k = newSessionKey();
    const c = chain(k, {}, { accountNumber: "61", sequence: "7" });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    await ss.send("Do", ["look"], await ss.simulate("Do", ["look"]));
    const probe = decodeTx(c.sims[0] ?? new Uint8Array());
    expect(probe.signature).toHaveLength(0);
    expect(probe.sessionAddr).toBe(k.address); // the chain still applies the session's rules
    expect(verifies(c.sims[0] ?? new Uint8Array(), [look], { chainId: "dev", accountNumber: "61", sequence: "7" })).toBe(false);
    // the real send, with the same sequence, does verify
    expect(verifies(c.sent[0] ?? new Uint8Array(), [look], { chainId: "dev", accountNumber: "61", sequence: "7" })).toBe(true);
  });

  it("a key signer's (a burner's) simulation of a tip carries no signature", async () => {
    const k = newSessionKey();
    const simulate = vi.fn((_tx: Uint8Array): Promise<Simulation> => Promise.resolve(sim(5_000_000n)));
    const rpc = fakeRpc({
      account: (a) => Promise.resolve({ address: a, accountNumber: "60", sequence: "3", ugnot: 100_000_000n, pubKeyB64: null }),
      gasPrice: () => Promise.resolve(DEFAULT_GAS_PRICE),
      simulate,
    });
    const tip = callMessage(k.address, WORLD, "Tip", ["commons"], "5000000ugnot");
    await keySigner(rpc, "dev", k).simulate([tip]);
    const bytes = simulate.mock.calls[0]?.[0] ?? new Uint8Array();
    expect(decodeTx(bytes).signature).toHaveLength(0);
    expect(verifies(bytes, [tip], { chainId: "dev", accountNumber: "60", sequence: "3" })).toBe(false);
  });
});

describe("a package deploy", () => {
  const files = [{ name: "gnomod.toml", body: 'module = "gno.land/r/x/lantern/v1"\ngno = "0.9"\n' }, { name: "lantern.gno", body: "package lantern\n" }];

  it("a key signer signs its simulation (the chain demands it for code) with the sequence the real tx uses", async () => {
    const k = newSessionKey();
    const sent: Uint8Array[] = [];
    const simulate = vi.fn((_tx: Uint8Array): Promise<Simulation> => Promise.resolve(sim(28_000_000n, 1_350_000n)));
    const rpc = fakeRpc({
      account: (a) => Promise.resolve({ address: a, accountNumber: "60", sequence: "3", ugnot: 100_000_000n, pubKeyB64: null }),
      gasPrice: () => Promise.resolve(DEFAULT_GAS_PRICE),
      simulate,
      broadcastCommit: (b) => { sent.push(b); return Promise.resolve(outcome()); },
    });
    const m = addPackageMessage(k.address, "gno.land/r/x/lantern/v1", "lantern", files, "5000000ugnot");
    const signer = keySigner(rpc, "dev", k);
    expect((await signer.simulate([m])).depositUgnot).toBe(1_350_000n);
    const probe = simulate.mock.calls[0]?.[0] ?? new Uint8Array();
    expect(decodeTx(probe).typeUrls).toEqual(["/vm.m_addpkg"]);
    expect(verifies(probe, [m], { chainId: "dev", accountNumber: "60", sequence: "3" })).toBe(true);
    await signer.send([m], "");
    expect(verifies(sent[0] ?? new Uint8Array(), [m], { chainId: "dev", accountNumber: "60", sequence: "3" })).toBe(true);
    expect(decodeTx(sent[0] ?? new Uint8Array()).gasWanted).toBe(gasWantedFor(28_000_000n));
  });

  it("is never simulated unsigned (an Adena preview): the wallet sizes it", async () => {
    const k = newSessionKey();
    const simulate = vi.fn();
    const rpc = fakeRpc({ simulate });
    const m = addPackageMessage(k.address, "gno.land/r/x/lantern/v1", "lantern", files, "5000000ugnot");
    expect(await failure(simulateUnsigned(rpc, [m], toBase64(k.pub)))).toMatchObject({ code: "unsupported" });
    expect(simulate).not.toHaveBeenCalled();
  });
});

describe("a gas price far above the floor, and a fee ceiling (WS-4)", () => {
  it("refuses a gas price over 10× the floor before simulating or signing", async () => {
    const k = newSessionKey();
    const c = chain(k, { gasPrice: () => Promise.resolve({ gas: 1000n, amount: 5000n }) });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    const e = await failure(ss.simulate("Do", ["look"]));
    expect(e).toMatchObject({ code: "price-spike", action: "retry" });
    expect(e.message).toMatch(/5000× its usual price/u);
    expect(c.sims).toHaveLength(0);
    expect(c.sent).toHaveLength(0);
    // the same for a burner
    const rpc = fakeRpc({
      account: (a) => Promise.resolve({ address: a, accountNumber: "60", sequence: "3", ugnot: 100_000_000n, pubKeyB64: null }),
      gasPrice: () => Promise.resolve({ gas: 1000n, amount: 5000n }),
    });
    expect((await failure(keySigner(rpc, "dev", k).send([callMessage(k.address, WORLD, "Do", ["look"])], ""))).code).toBe("price-spike");
  });

  it("caps the probe at what the fee ceiling buys, and never signs a fee above it", async () => {
    const k = newSessionKey();
    // 8× the floor: allowed, but 0.25 GNOT buys only 31.25M gas
    const c = chain(k, { gasPrice: () => Promise.resolve({ gas: 1000n, amount: 8n }) }, { spendLimit: 20_000_000n });
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    await ss.simulate("Do", ["look"]);
    expect(decodeTx(c.sims[0] ?? new Uint8Array()).gasWanted).toBe(31_250_000n);
    const e = await failure(ss.send("Do", ["look"], sim(40_000_000n)));
    expect(e.code).toBe("price-spike");
    expect(e.message).toMatch(/more than the 0.25 GNOT Warren lets one command spend/u);
    expect(c.sent).toHaveLength(0);
    // a key signer with a lower ceiling (its default, 1 GNOT, is what 100M gas costs at 10× the floor)
    const broadcastCommit = vi.fn();
    const rpc = fakeRpc({
      account: (a) => Promise.resolve({ address: a, accountNumber: "60", sequence: "3", ugnot: 100_000_000n, pubKeyB64: null }),
      gasPrice: () => Promise.resolve({ gas: 1000n, amount: 10n }),
      simulate: () => Promise.resolve(sim(60_000_000n)),
      broadcastCommit,
    });
    const capped = keySigner(rpc, "dev", k, { maxFeeUgnot: 500_000n });
    expect((await failure(capped.send([callMessage(k.address, WORLD, "Do", ["look"])], ""))).message).toMatch(/more than the 0.5 GNOT/u);
    expect(broadcastCommit).not.toHaveBeenCalled();
  });
});

describe("simulateUnsigned", () => {
  it("previews a master's tx from its public key alone", async () => {
    const k = newSessionKey();
    const simulate = vi.fn((_tx: Uint8Array) => Promise.resolve(sim(9_000_000n, 200_000n)));
    const rpc = fakeRpc({
      account: (a) => Promise.resolve({ address: a, accountNumber: "60", sequence: "0", ugnot: 10_000_000n, pubKeyB64: null }),
      gasPrice: () => Promise.resolve(DEFAULT_GAS_PRICE),
      simulate,
    });
    const s = await simulateUnsigned(rpc, [callMessage(k.address, WORLD, "Join", ["mira"])], toBase64(k.pub));
    expect(s.depositUgnot).toBe(200_000n);
    const d = decodeTx(simulate.mock.calls[0]?.[0] ?? new Uint8Array());
    expect(d.signature).toHaveLength(0);
    expect(d.pub).toEqual(k.pub);
    expect(d.gasWanted).toBe(80_000_000n); // the probe cap: 10 GNOT buys more
    await expect(simulateUnsigned(rpc, [look], toBase64(k.pub))).rejects.toThrow(RangeError);
  });
});

describe("sessionSigner probes", () => {
  it("does not second-guess its own spend-limit verdict with a smaller probe", async () => {
    const k = newSessionKey();
    const c = chain(k, {}, { spendLimit: 30_000n });
    c.simulate.mockImplementation(() => Promise.reject(new WarrenTxError({ code: "out-of-gas", message: "oog" })));
    const ss = sessionSigner(c.rpc, "dev", MASTER, WORLD, k);
    expect((await failure(ss.simulate("Do", ["look"]))).code).toBe("spend-limit");
    expect(c.simulate).toHaveBeenCalledTimes(1);
  });
});
