import { decodeTxMessages } from "@gnolang/gno-js-client";
import { Tx, Wallet, type Provider } from "@gnolang/tm2-js-client";
import { describe, expect, it, vi } from "vitest";

import {
  WarrenTxError, broadcast, callMessage, encodeMessage, grantMessage, newSessionKey, signBytes, signTx, txHash, waitForTx,
  type UnsignedTx,
} from "../src/index.ts";
import { MASTER, WORLD, decodeTx, fakeRpc, outcome, verifies } from "./helpers.ts";

const acct = { chainId: "dev", accountNumber: "60", sequence: "7" };

/** tm2-js-client's own signing path, for a golden comparison. */
async function tm2Sign(priv: Uint8Array, tx: UnsignedTx): Promise<Uint8Array> {
  const wallet = await Wallet.fromPrivateKey(priv);
  const provider = { getStatus: () => Promise.resolve({ node_info: { network: acct.chainId } }) } as unknown as Provider;
  wallet.connect(provider);
  const signed = await wallet.signTransaction(
    { messages: tx.msgs.map(encodeMessage), fee: { gas_wanted: tx.gasWanted, gas_fee: `${tx.feeUgnot.toString()}ugnot` }, signatures: [], memo: tx.memo },
    decodeTxMessages,
    { accountNumber: acct.accountNumber, sequence: acct.sequence },
  );
  return Tx.encode(signed).finish();
}

describe("signTx", () => {
  it("produces the same bytes as tm2-js-client's Wallet.signTransaction", async () => {
    const k = newSessionKey();
    const tx: UnsignedTx = {
      msgs: [
        callMessage(k.address, WORLD, "Join", ["mira"]),
        grantMessage({ master: k.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt: 1_800_000_000 }),
      ],
      gasWanted: 13_000_000n, feeUgnot: 13_000n, memo: "warren: join <&>",
    };
    expect(signTx(tx, k, acct)).toEqual(await tm2Sign(k.priv, tx));
  });

  it("signs a session tx with the session's account but keeps the master as caller", () => {
    const s = newSessionKey();
    const msgs = [callMessage(MASTER, WORLD, "Do", ["look"])];
    const bytes = signTx({ msgs, gasWanted: 2_000_000n, feeUgnot: 2_000n, memo: "" }, s, acct, s.address);
    const d = decodeTx(bytes);
    expect(d.sessionAddr).toBe(s.address);
    expect(d.pub).toEqual(s.pub);
    expect(d.calls[0]?.caller).toBe(MASTER);
    expect(d.calls[0]?.max_deposit).toBe("500000ugnot");
    expect(verifies(bytes, msgs, acct)).toBe(true);
    // session_addr is not in the sign bytes: the signature is the same without it.
    const plain = decodeTx(signTx({ msgs, gasWanted: 2_000_000n, feeUgnot: 2_000n, memo: "" }, s, acct));
    expect(plain.sessionAddr).toBe("");
    expect(plain.signature).toEqual(d.signature);
    expect(verifies(bytes, msgs, { ...acct, sequence: "8" })).toBe(false);
  });

  it("escapes HTML characters as Go does and refuses lone surrogates", () => {
    const tx: UnsignedTx = { msgs: [callMessage(MASTER, WORLD, "Do", ["'<b>&</b>"])], gasWanted: 2_000_000n, feeUgnot: 2_000n, memo: "" };
    const text = new TextDecoder().decode(signBytes(tx, acct));
    const u = (hex: string): string => `${String.fromCharCode(92)}u${hex}`;
    expect(text).toContain(`'${u("003c")}b${u("003e")}${u("0026")}${u("003c")}/b${u("003e")}`);
    expect(text.startsWith('{"account_number":"60","chain_id":"dev","fee":{"amount":[{"amount":"2000","denom":"ugnot"}],"gas":"2000000"}')).toBe(true);
    const lone = String.fromCharCode(0xd800);
    expect(() => signBytes({ ...tx, memo: lone }, acct)).toThrow(RangeError);
    expect(() => signBytes({ ...tx, msgs: [callMessage(MASTER, WORLD, "Do", [`'${lone}`])] }, acct)).toThrow(RangeError);
    expect(() => signBytes({ ...tx, feeUgnot: 0n }, acct)).toThrow(RangeError);
    expect(() => signBytes({ ...tx, gasWanted: 0n }, acct)).toThrow(RangeError);
  });
});

describe("broadcast", () => {
  const bytes = Uint8Array.of(1, 2, 3);
  const timeout = new WarrenTxError({ code: "timeout", message: "no answer", detail: "timed out" });

  it("returns the committed outcome", async () => {
    const rpc = fakeRpc({ broadcastCommit: () => Promise.resolve(outcome()) });
    await expect(broadcast(rpc, bytes)).resolves.toEqual(outcome());
  });

  it("looks the tx up by its hash after a timeout, and never resends", async () => {
    const commit = vi.fn(() => Promise.reject(timeout));
    let lookups = 0;
    const txByHash = vi.fn((hash: string) => {
      expect(hash).toBe(txHash(bytes));
      lookups++;
      return Promise.resolve(lookups < 3 ? null : outcome({ hash }));
    });
    const out = await broadcast(fakeRpc({ broadcastCommit: commit, txByHash }), bytes, { pollMs: 1, waitMs: 1_000 });
    expect(out.hash).toBe(txHash(bytes));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(txByHash).toHaveBeenCalledTimes(3);
  });

  it("keeps polling through network errors, then says it is unconfirmed (never 'not run')", async () => {
    const net = new WarrenTxError({ code: "network", message: "offline" });
    const rpc = fakeRpc({ broadcastCommit: () => Promise.reject(net), txByHash: () => Promise.reject(net) });
    const e = await broadcast(rpc, bytes, { pollMs: 5, waitMs: 20 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(WarrenTxError);
    expect((e as WarrenTxError).code).toBe("unconfirmed");
    expect((e as WarrenTxError).sentHash).toBe(txHash(bytes));
    expect((e as WarrenTxError).hash).toBeNull();
    expect((e as WarrenTxError).message).not.toMatch(/not run|not sent/u);
  });

  it("a lookup that fails for another reason after sending is unconfirmed too (WS-5)", async () => {
    const odd = new WarrenTxError({ code: "unknown", message: "Something went wrong.", detail: "rpc said no" });
    const rpc = fakeRpc({ broadcastCommit: () => Promise.reject(timeout), txByHash: () => Promise.reject(odd) });
    const e = await broadcast(rpc, bytes, { pollMs: 5, waitMs: 20 }).catch((x: unknown) => x);
    expect((e as WarrenTxError).code).toBe("unconfirmed");
    expect((e as WarrenTxError).sentHash).toBe(txHash(bytes));
  });

  it("passes chain refusals through untouched", async () => {
    const refused = new WarrenTxError({ code: "session-expired", message: "expired" });
    const txByHash = vi.fn();
    await expect(broadcast(fakeRpc({ broadcastCommit: () => Promise.reject(refused), txByHash }), bytes)).rejects.toBe(refused);
    expect(txByHash).not.toHaveBeenCalled();
  });

  it("waitForTx reports a failed tx's error", async () => {
    const failed = new WarrenTxError({ code: "out-of-gas", message: "oog" }).landed("h", 3);
    await expect(waitForTx(fakeRpc({ txByHash: () => Promise.reject(failed) }), "h", { pollMs: 1, waitMs: 10 })).rejects.toBe(failed);
  });
});
