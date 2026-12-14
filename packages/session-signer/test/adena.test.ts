// The Adena adapter against a mock of window.adena that answers as Adena
// v1.23.0 does (it resolves, never throws; a dApp's DoContract broadcasts
// with broadcast_tx_sync and returns the hash).

import { describe, expect, it, vi } from "vitest";

import {
  WarrenTxError, adenaSigner, callMessage, grantMessage, newSessionKey, toBase64,
  type AdenaContractOptions, type AdenaDoContractParams, type AdenaLike, type AdenaResponse,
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
