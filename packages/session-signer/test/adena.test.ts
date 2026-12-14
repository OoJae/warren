// The Adena adapter against a mock of window.adena that answers as Adena
// v1.23.0 to v1.24.0 do (it resolves, never throws; a dApp's DoContract
// broadcasts with broadcast_tx_sync and returns the hash, in hex from 1.24).

import { describe, expect, it, vi } from "vitest";

import {
  WarrenTxError, adenaSigner, callMessage, grantMessage, newSessionKey, revokeMessage, toBase64,
  type AdenaContractOptions, type AdenaDoContractParams, type AdenaLike, type AdenaResponse, type Rpc,
} from "../src/index.ts";
import type { AdenaMessage } from "../src/types.ts";
import { WORLD, fakeRpc, outcome, sim } from "./helpers.ts";

const RPC_URL = "http://127.0.0.1:26657";
const HASH = "ApT1g9Qbnw0Ce7vXa2W0hWBo4jJ1bKbtm5KnCwlA6cM=";
const k = newSessionKey();
const msgs = [
  callMessage(k.address, WORLD, "Join", ["mira"]),
  grantMessage({ master: k.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt: 1_800_000_000 }),
];

function adena(resp: AdenaResponse | Error): AdenaLike & { calls: [AdenaDoContractParams, AdenaContractOptions | undefined][] } {
  const calls: [AdenaDoContractParams, AdenaContractOptions | undefined][] = [];
  return {
    calls,
    DoContract(params, options) {
      calls.push([params, options]);
      return resp instanceof Error ? Promise.reject(resp) : Promise.resolve(resp);
    },
  };
}

const ok: AdenaResponse = { code: 0, status: "success", type: "TRANSACTION_SUCCESS", message: "Transaction has been successfully executed.", data: { hash: HASH, height: "0" } };

async function failure(p: Promise<unknown>): Promise<WarrenTxError> {
  const e = await p.then(() => null, (x: unknown) => x);
  if (!(e instanceof WarrenTxError)) throw new Error(`expected a WarrenTxError, got ${String(e)}`);
  return e;
}

describe("adenaSigner", () => {
  it("asks once for both messages, then reports what the block says", async () => {
    const a = adena(ok);
    let polls = 0;
    const txByHash = vi.fn((h: string) => Promise.resolve(++polls < 2 ? null : outcome({ hash: h, returns: ["welcome"] })));
    const m = adenaSigner(a, { rpc: fakeRpc({ txByHash }), chainId: "dev", rpcUrl: RPC_URL, address: k.address, pollMs: 1 });
    const out = await m.send(msgs, "warren: join");
    expect(out.returns).toEqual(["welcome"]);
    expect(a.calls).toHaveLength(1);
    expect(a.calls[0]?.[0]).toEqual({ messages: msgs, memo: "warren: join", networkInfo: { chainId: "dev", rpcUrl: RPC_URL } });
    expect(a.calls[0]?.[1]).toEqual({ withNotification: false, isVisibleResult: false });
    expect(txByHash).toHaveBeenCalledWith(HASH);
  });

  it("reports a tx that passed CheckTx but failed in the block", async () => {
    const failed = new WarrenTxError({ code: "world-refusal", message: "this account has already joined" }).landed(HASH, 9);
    const m = adenaSigner(adena(ok), { rpc: fakeRpc({ txByHash: () => Promise.reject(failed) }), chainId: "dev", rpcUrl: RPC_URL, address: k.address });
    await expect(m.send(msgs, "")).rejects.toBe(failed);
  });

  it("maps Adena's refusals", async () => {
    const rpc = fakeRpc({});
    const cases: [AdenaResponse, string][] = [
      [{ code: 4000, status: "failure", type: "TRANSACTION_REJECTED", message: "The transaction has been rejected by the user." }, "rejected"],
      [{ code: 1000, status: "failure", type: "NOT_CONNECTED", message: "" }, "not-connected"],
      [{ code: 1003, status: "failure", type: "WALLET_LOCKED", message: "" }, "wallet-locked"],
      [{ code: 4005, status: "failure", type: "UNSUPPORTED_TYPE", message: "" }, "unsupported"],
      [{ code: 4001, status: "failure", type: "TRANSACTION_FAILED", message: "", data: { hash: HASH, error: "Error: session expired error", log: "" } }, "session-expired"],
      [{ code: 4001, status: "failure", type: "TRANSACTION_FAILED", message: "", data: { hash: HASH, error: "Error: insufficient funds error", log: "" } }, "insufficient-funds"],
      [{ code: 4001, status: "failure", type: "TRANSACTION_FAILED", message: "", data: { hash: HASH, error: "Error: unknown error: /std.SessionLimitError", log: "" } }, "too-many-sessions"],
      [{ code: 4001, status: "failure", type: "TRANSACTION_FAILED", message: "", data: { hash: HASH, error: "Error: unauthorized error", log: "signature verification failed; verify correct account, sequence, and chain-id" } }, "sequence"],
      [{ code: 9999, status: "failure", type: "SOMETHING_NEW", message: "" }, "unknown"],
    ];
    for (const [resp, code] of cases) {
      const e = await failure(adenaSigner(adena(resp), { rpc, chainId: "dev", rpcUrl: RPC_URL, address: k.address }).send(msgs, ""));
      expect(e.code, resp.type).toBe(code);
    }
  });

  it("maps Adena 1.24's refusals at CheckTx (\"broadcast_tx_sync failed: <@type>\")", async () => {
    // gno-provider.ts sendTransactionSync throws TM2Error("broadcast_tx_sync failed: " + @type, log);
    // the approval window answers TRANSACTION_FAILED with data {hash (hex), error: String(that error), log}.
    const rpc = fakeRpc({});
    const hex = Buffer.from(HASH, "base64").toString("hex");
    const at = (error: string, log = ""): AdenaResponse => ({ code: 4001, status: "failure", type: "TRANSACTION_FAILED", message: "", data: { hash: hex, error, log } });
    const cases: [AdenaResponse, string][] = [
      [at("Error: broadcast_tx_sync failed: /std.InsufficientFeeError", "insufficient fees; got: {Gas-Wanted: 2000000000, Gas-Fee 100000ugnot}, required (minimum): 2000000ugnot"), "insufficient-fee"],
      [at("Error: broadcast_tx_sync failed: /std.InsufficientFundsError", "insufficient funds to pay for fees; 0ugnot < 2000ugnot"), "insufficient-funds"],
      [at("Error: broadcast_tx_sync failed: /std.UnknownAddressError", "account g1x does not exist"), "insufficient-funds"],
      [at("Error: broadcast_tx_sync failed: /std.UnauthorizedError", "signature verification failed; verify correct account, sequence, and chain-id"), "sequence"],
      [at("Error: broadcast_tx_sync failed: /std.SessionNotFoundError"), "session-missing"],
      [at("Error: broadcast_tx_sync failed: /std.SessionLimitError"), "too-many-sessions"],
      [at("Error: broadcast_tx_sync failed"), "unknown"],
      [at("Error: Request failed with status code 502"), "unknown"],
    ];
    for (const [resp, code] of cases) {
      const e = await failure(adenaSigner(adena(resp), { rpc, chainId: "dev", rpcUrl: RPC_URL, address: k.address }).send(msgs, ""));
      expect(e.code, (resp.data as { error: string }).error).toBe(code);
    }
  });

  it("does not promise a retry it will not make when the fee Adena signed was too low", async () => {
    const resp: AdenaResponse = { code: 4001, status: "failure", type: "TRANSACTION_FAILED", message: "", data: { hash: "", error: "Error: broadcast_tx_sync failed: /std.InsufficientFeeError", log: "insufficient fees" } };
    const e = await failure(adenaSigner(adena(resp), { rpc: fakeRpc({}), chainId: "dev", rpcUrl: RPC_URL, address: k.address }).send(msgs, ""));
    expect(e.code).toBe("insufficient-fee");
    expect(e.message).not.toMatch(/retrying/iu);
    expect(e.message).toMatch(/nothing happened/iu);
  });

  it("treats a thrown DoContract as a lost connection", async () => {
    const e = await failure(adenaSigner(adena(new Error("Extension context invalidated.")), { rpc: fakeRpc({}), chainId: "dev", rpcUrl: RPC_URL, address: k.address }).send(msgs, ""));
    expect(e).toMatchObject({ code: "not-connected", action: "reconnect" });
  });

  it("says so when the tx never shows up, and when Adena gives no hash", async () => {
    const never = adenaSigner(adena(ok), { rpc: fakeRpc({ txByHash: () => Promise.resolve(null) }), chainId: "dev", rpcUrl: RPC_URL, address: k.address, pollMs: 2, waitMs: 10 });
    const e = await failure(never.send(msgs, ""));
    expect(e.code).toBe("unconfirmed");
    expect(e.sentHash).not.toBeNull();
    // after Adena's success any lookup failure is still "unconfirmed", never "not sent" (WS-5)
    const odd = adenaSigner(adena(ok), {
      rpc: fakeRpc({ txByHash: () => Promise.reject(new WarrenTxError({ code: "unknown", message: "Something went wrong." })) }),
      chainId: "dev", rpcUrl: RPC_URL, address: k.address, pollMs: 2, waitMs: 10,
    });
    expect((await failure(odd.send(msgs, ""))).code).toBe("unconfirmed");
    const noHash = adenaSigner(adena({ ...ok, data: {} }), { rpc: fakeRpc({}), chainId: "dev", rpcUrl: RPC_URL, address: k.address });
    expect((await failure(noHash.send(msgs, ""))).code).toBe("unknown");
  });

  it("only signs for the connected account", async () => {
    const other = newSessionKey().address;
    const m = adenaSigner(adena(ok), { rpc: fakeRpc({}), chainId: "dev", rpcUrl: RPC_URL, address: other });
    await expect(m.send(msgs, "")).rejects.toThrow(RangeError);
    expect(() => adenaSigner(adena(ok), { rpc: fakeRpc({}), chainId: "dev", rpcUrl: RPC_URL, address: "nope" })).toThrow(RangeError);
  });

  it("never hands Adena a package whose files are out of order (Adena does not sort them, and the chain refuses)", async () => {
    const a = adena(ok);
    const m = adenaSigner(a, { rpc: fakeRpc({}), chainId: "dev", rpcUrl: RPC_URL, address: k.address });
    const unsorted: AdenaMessage = {
      type: "/vm.m_addpkg",
      value: {
        creator: k.address, send: "", max_deposit: "1ugnot",
        package: { name: "cellar", path: `gno.land/r/${k.address}/cellar/v1`, files: [{ name: "gnomod.toml", body: "" }, { name: "cellar.gno", body: "package cellar\n" }] },
      },
    };
    await expect(m.send([unsorted], "")).rejects.toThrow(/sorted by name/u);
    expect(a.calls).toHaveLength(0);
  });

  describe("a transaction of session messages only", () => {
    // Adena 1.23.0 to 1.24.0 neither simulates nor prices such a transaction:
    // it signs the gasWanted and gasFee the page passes, or 2,000,000,000 gas
    // for 100,000 ugnot when it passes none, twenty times under the chain's
    // price (hooks/wallet/transaction-gas/session-admin-static-fee.ts,
    // services/transaction/transaction.ts createDocument).
    const sessionPub = newSessionKey().pub;
    const revoke = revokeMessage(k.address, sessionPub);
    const grant = grantMessage({ master: k.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt: 1_800_000_000 });
    const found = (): Promise<ReturnType<typeof outcome>> => Promise.resolve(outcome({ hash: HASH }));
    const chain = (over: Partial<Rpc> = {}): Rpc => fakeRpc({
      account: (a) => Promise.resolve({ address: a, accountNumber: "1", sequence: "4", ugnot: 50_000_000n, pubKeyB64: toBase64(k.pub) }),
      gasPrice: () => Promise.resolve({ gas: 1000n, amount: 1n }),
      txByHash: found,
      ...over,
    });
    const params = (a: ReturnType<typeof adena>): AdenaDoContractParams | undefined => a.calls.at(0)?.[0];

    it("passes gas and fee sized from the chain's simulation, at the chain's price", async () => {
      const a = adena(ok);
      const simulate = vi.fn(() => Promise.resolve(sim(935_164n)));
      const m = adenaSigner(a, { rpc: chain({ simulate }), chainId: "dev", rpcUrl: RPC_URL, address: k.address, pubKeyB64: toBase64(k.pub), pollMs: 1 });
      await m.send([revoke], "warren: revoke the play session");
      expect(simulate).toHaveBeenCalledTimes(1);
      // ceil(935,164 × 1.2) + 500,000 is under the 2,000,000 floor; at 1 ugnot per 1,000 gas that is 2,000 ugnot
      expect(params(a)).toEqual({ messages: [revoke], memo: "warren: revoke the play session", networkInfo: { chainId: "dev", rpcUrl: RPC_URL }, gasWanted: 2_000_000, gasFee: 2_000 });
      const big = adena(ok);
      const dear = chain({ simulate: () => Promise.resolve(sim(9_000_000n)), gasPrice: () => Promise.resolve({ gas: 1000n, amount: 3n }) });
      await adenaSigner(big, { rpc: dear, chainId: "dev", rpcUrl: RPC_URL, address: k.address, pubKeyB64: toBase64(k.pub), pollMs: 1 }).send([revoke, grant], "");
      // ceil(9,000,000 × 1.2) + 500,000 = 11,300,000 gas, at 3 ugnot per 1,000
      expect(params(big)).toMatchObject({ gasWanted: 11_300_000, gasFee: 33_900 });
    });

    it("falls back to 2,000,000 gas a message when the chain cannot simulate it first", async () => {
      // no public key from Adena (an account that never signed), or a simulation that fails: Adena's own session screens fall back the same way
      const blind = adena(ok);
      await adenaSigner(blind, { rpc: chain(), chainId: "dev", rpcUrl: RPC_URL, address: k.address, pollMs: 1 }).send([revoke, grant], "");
      expect(params(blind)).toMatchObject({ gasWanted: 4_000_000, gasFee: 4_000 });
      const failing = adena(ok);
      const refused = chain({ simulate: () => Promise.reject(new WarrenTxError({ code: "network", message: "Can't reach the chain." })) });
      await adenaSigner(failing, { rpc: refused, chainId: "dev", rpcUrl: RPC_URL, address: k.address, pubKeyB64: toBase64(k.pub), pollMs: 1 }).send([grant], "");
      expect(params(failing)).toMatchObject({ gasWanted: 2_000_000, gasFee: 2_000 });
      // no price from the node: the chain's floor
      const unpriced = adena(ok);
      await adenaSigner(unpriced, { rpc: chain({ gasPrice: () => Promise.reject(new Error("down")) }), chainId: "dev", rpcUrl: RPC_URL, address: k.address, pollMs: 1 }).send([revoke], "");
      expect(params(unpriced)).toMatchObject({ gasWanted: 2_000_000, gasFee: 2_000 });
    });

    it("shows the chain's refusal from its simulation, and never asks Adena to approve what the chain refused", async () => {
      // a revoke of a session that is not there, or a grant past the account's limit, fails in the block: approved, it would cost its fee
      const refusals = [
        new WarrenTxError({ code: "session-missing", message: "This session was revoked or doesn't exist on this network.", action: "renew", detail: "/std.SessionNotFoundError" }),
        new WarrenTxError({ code: "too-many-sessions", message: "Your account holds too many sessions.", action: "revoke-old", detail: "/std.SessionLimitError" }),
        new WarrenTxError({ code: "insufficient-funds", message: "Your account is out of GNOT.", action: "faucet", detail: "/std.InsufficientFundsError" }),
      ];
      for (const refusal of refusals) {
        const a = adena(ok);
        const m = adenaSigner(a, { rpc: chain({ simulate: () => Promise.reject(refusal) }), chainId: "dev", rpcUrl: RPC_URL, address: k.address, pubKeyB64: toBase64(k.pub), pollMs: 1 });
        await expect(m.send([revoke], ""), refusal.code).rejects.toBe(refusal);
        expect(a.calls, refusal.code).toHaveLength(0);
      }
      // a failure that says nothing about the transaction (an error Warren does not read) still falls back
      const a = adena(ok);
      const odd = chain({ simulate: () => Promise.reject(new WarrenTxError({ code: "unknown", message: "Something went wrong." })) });
      await adenaSigner(a, { rpc: odd, chainId: "dev", rpcUrl: RPC_URL, address: k.address, pubKeyB64: toBase64(k.pub), pollMs: 1 }).send([revoke], "");
      expect(params(a)).toMatchObject({ gasWanted: 2_000_000, gasFee: 2_000 });
    });

    it("never passes a zero fee (Adena would sign its 100,000 ugnot default instead)", async () => {
      const a = adena(ok);
      await adenaSigner(a, { rpc: chain({ gasPrice: () => Promise.resolve({ gas: 1000n, amount: 0n }) }), chainId: "dev", rpcUrl: RPC_URL, address: k.address, pollMs: 1 }).send([revoke], "");
      expect(params(a)).toMatchObject({ gasWanted: 2_000_000, gasFee: 1 });
    });

    it("refuses to price one at a gas price far above the chain's floor", async () => {
      const a = adena(ok);
      const spike = chain({ gasPrice: () => Promise.resolve({ gas: 1000n, amount: 50n }) });
      const e = await failure(adenaSigner(a, { rpc: spike, chainId: "dev", rpcUrl: RPC_URL, address: k.address, pollMs: 1 }).send([revoke], ""));
      expect(e.code).toBe("price-spike");
      expect(a.calls).toHaveLength(0);
    });

    it("leaves a transaction with a call to Adena's own simulation", async () => {
      const a = adena(ok);
      const simulate = vi.fn(() => Promise.resolve(sim(9_000_000n)));
      await adenaSigner(a, { rpc: chain({ simulate }), chainId: "dev", rpcUrl: RPC_URL, address: k.address, pubKeyB64: toBase64(k.pub), pollMs: 1 })
        .send([callMessage(k.address, WORLD, "Leave", []), revoke], "");
      expect(simulate).not.toHaveBeenCalled();
      expect(params(a)).not.toHaveProperty("gasWanted");
      expect(params(a)).not.toHaveProperty("gasFee");
    });
  });

  it("previews the cost from the public key, when Adena shared it", async () => {
    const simulate = vi.fn(() => Promise.resolve(sim(12_000_000n, 250_000n)));
    const rpc = fakeRpc({
      account: (a) => Promise.resolve({ address: a, accountNumber: "1", sequence: "0", ugnot: 50_000_000n, pubKeyB64: null }),
      gasPrice: () => Promise.resolve({ gas: 1000n, amount: 1n }),
      simulate,
    });
    const m = adenaSigner(adena(ok), { rpc, chainId: "dev", rpcUrl: RPC_URL, address: k.address, pubKeyB64: toBase64(k.pub) });
    expect((await m.simulate(msgs)).depositUgnot).toBe(250_000n);
    const blind = adenaSigner(adena(ok), { rpc, chainId: "dev", rpcUrl: RPC_URL, address: k.address });
    expect((await failure(blind.simulate(msgs))).code).toBe("unknown");
  });
});
