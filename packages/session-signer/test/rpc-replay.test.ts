// The RPC client against responses recorded on a local gnodev (gno v1.8.1):
// every chain refusal Warren can meet, decoded and mapped as the chain
// actually reports it.

import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_GAS_PRICE, WarrenTxError, addressFromPubKey, createRpc, failedMessageOf, mapChainError, newSessionKey, normalizeTxHash,
  pubKeyFromBase64, type TxErrorCode,
} from "../src/index.ts";
import { type Exchange, MASTER, SESSION, WORLD, exchanges, fixtures, jsonResponse, replayRpc } from "./helpers.ts";

const last = (label: string) => {
  const x = exchanges(label);
  const e = x[x.length - 1];
  if (!e) throw new Error(label);
  return [e];
};

async function failure(p: Promise<unknown>): Promise<WarrenTxError> {
  const e = await p.then(() => null, (x: unknown) => x);
  if (!(e instanceof WarrenTxError)) throw new Error(`expected a WarrenTxError, got ${String(e)}`);
  return e;
}

const anyTx = Uint8Array.of(1);

describe("reads", () => {
  it("status", async () => {
    const s = await replayRpc(exchanges("status")).status();
    expect(s.chainId).toBe("dev");
    expect(s.height).toBeGreaterThan(0);
    expect(s.time).toBeGreaterThan(1_700_000_000);
  });

  it("gas price, never below the floor", async () => {
    const p = await replayRpc(exchanges("gasprice")).gasPrice();
    expect(p.amount * DEFAULT_GAS_PRICE.gas >= DEFAULT_GAS_PRICE.amount * p.gas).toBe(true);
  });

  it("an account, and a missing one", async () => {
    expect(await replayRpc(exchanges("account")).account(MASTER)).toEqual({
      address: MASTER, accountNumber: "60", sequence: "0", ugnot: 30_000_000n, pubKeyB64: null,
    });
    expect(await replayRpc(exchanges("account-missing")).account(newSessionKey().address)).toBeNull();
    await expect(replayRpc([]).account("not-an-address")).rejects.toThrow(RangeError);
  });

  it("a session, a missing one, and the list", async () => {
    const s = await replayRpc(exchanges("session")).session(MASTER, SESSION);
    expect(s).toMatchObject({
      address: SESSION, master: MASTER, sequence: "0", spendLimit: 5_000_000n, spendPeriod: 86_400, spendUsed: 0n,
      allowPaths: [`vm/exec:${WORLD}`],
    });
    expect(s?.expiresAt).toBeGreaterThan(1_700_000_000);
    expect(await replayRpc(exchanges("session-missing")).session(MASTER, newSessionKey().address)).toBeNull();
    const all = await replayRpc(exchanges("sessions")).sessions(MASTER);
    expect(all.map((x) => x.address)).toContain(SESSION);
    // the chain keeps each session's public key from its grant: enough to revoke a session whose key is lost (WS-6)
    const pub = all.find((x) => x.address === SESSION)?.pubKeyB64 ?? "";
    expect(addressFromPubKey(pubKeyFromBase64(pub))).toBe(SESSION);
  });

  it("a tx by hash, and one not (yet) known", async () => {
    const rpc = replayRpc(exchanges("tx-by-hash"));
    const hash = String(exchanges("tx-by-hash")[0]?.request.params["hash"]);
    const out = await rpc.txByHash(hash);
    expect(out?.returns[0]).toMatch(/Threshold/u);
    expect(out?.feeUgnot).toBeGreaterThan(0n);
    expect(await replayRpc(exchanges("tx-not-found")).txByHash("ApT1g9Qbnw0Ce7vXa2W0hWBo4jJ1bKbtm5KnCwlA6cM=")).toBeNull();
  });

  it("takes hashes in hex as tm2-js-client reports them", async () => {
    const b64 = "ApT1g9Qbnw0Ce7vXa2W0hWBo4jJ1bKbtm5KnCwlA6cM=";
    const hex = Array.from(atob(b64), (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("").toUpperCase();
    expect(normalizeTxHash(hex)).toBe(b64);
    expect(normalizeTxHash(`0x${hex.toLowerCase()}`)).toBe(b64);
    expect(() => normalizeTxHash("nope")).toThrow(RangeError);
    const rpc = replayRpc(exchanges("tx-not-found"));
    await rpc.txByHash(hex);
    expect(rpc.sent[0]?.params["hash"]).toBe(b64);
  });
});

describe("simulate and broadcast", () => {
  it("simulates: gas used, events, storage deposit", async () => {
    const s = await replayRpc(last("simulate-look")).simulate(anyTx);
    expect(s.gasUsed).toBeGreaterThan(1_000_000n);
    expect(s.returns).toHaveLength(1);
    expect(s.returns?.[0]).toMatch(/^== The Threshold ==/u);
    expect(s.depositUgnot).toBe(s.events.reduce((n, e) => (e.kind === "deposit" ? n + e.ugnot : n), 0n));
  });

  it("broadcasts: the world's answer, fee, deposit", async () => {
    const out = await replayRpc(exchanges("send-look")).broadcastCommit(anyTx);
    expect(out.returns[0]).toMatch(/^== The Threshold ==/u);
    expect(out.height).toBeGreaterThan(0);
    expect(out.gasUsed).toBeGreaterThan(0n);
    expect(out.gasWanted).toBeGreaterThan(out.gasUsed ?? 0n);
  });

  it("a call without args (Leave) succeeds", async () => {
    const rpc = createRpc("http://x", { fetch: () => Promise.resolve(jsonResponse(fixtures.broadcasts["deliver-leave"])) });
    const out = await rpc.broadcastCommit(anyTx);
    expect(out.returns).toEqual([]);
  });

  const cases: [string, "exchange" | "broadcast", TxErrorCode, boolean, Partial<WarrenTxError>][] = [
    ["simulate-session-join", "exchange", "world-refusal", false, { action: "sign-master", worldText: "a session key cannot do this; sign with your main key" }],
    ["simulate-session-drop", "exchange", "world-refusal", false, { action: "sign-master" }],
    ["simulate-not-allowed", "exchange", "not-allowed", false, { action: "sign-master" }],
    ["simulate-out-of-gas", "exchange", "out-of-gas", false, { action: "retry" }],
    ["simulate-spend-limit", "exchange", "spend-limit", false, { action: "raise", ugnot: 5_000_000n, message: "Today's allowance is used up (5 GNOT)." }],
    ["simulate-after-revoke", "exchange", "session-missing", false, { action: "renew" }],
    ["broadcast-out-of-gas", "exchange", "out-of-gas", true, {}],
    ["broadcast-stale-sequence", "exchange", "sequence", false, {}],
    ["broadcast-world-refusal", "exchange", "world-refusal", true, {}],
    ["deliver-spend-limit", "broadcast", "spend-limit", true, { action: "raise" }],
    ["check-session-expired", "broadcast", "session-expired", false, { action: "renew" }],
    ["check-insufficient-funds", "broadcast", "insufficient-funds", false, { action: "faucet" }],
    ["check-insufficient-fee", "broadcast", "insufficient-fee", false, {}],
    ["deliver-too-many-sessions", "broadcast", "too-many-sessions", true, { action: "revoke-old" }],
    ["deliver-deposit-cap", "broadcast", "deposit-cap", true, { bytes: 93, ugnot: 9_300n }],
    ["deliver-grant-expired", "broadcast", "session-expired", true, {}],
  ];

  it.each(cases)("%s → %s", async (label, kind, code, landed, extra) => {
    let p: Promise<unknown>;
    if (kind === "broadcast") {
      const body = fixtures.broadcasts[label];
      p = createRpc("http://x", { fetch: () => Promise.resolve(jsonResponse(body)) }).broadcastCommit(anyTx);
    } else {
      const rpc = replayRpc(last(label));
      p = label.startsWith("simulate") ? rpc.simulate(anyTx) : rpc.broadcastCommit(anyTx);
    }
    const e = await failure(p);
    expect(e.code).toBe(code);
    expect(e.hash !== null).toBe(landed);
    if (landed) expect(e.height).toBeGreaterThan(0);
    expect(e).toMatchObject(extra);
    expect(e.detail.length).toBeLessThanOrEqual(300);
  });
});

describe("transport", () => {
  const status = exchanges("status")[0]?.response;

  it("retries reads after network errors", async () => {
    let n = 0;
    const f = vi.fn(() => (++n < 3 ? Promise.reject(new TypeError("fetch failed")) : Promise.resolve(jsonResponse(status))));
    const s = await createRpc("http://x", { fetch: f, retryDelaysMs: [0, 0] }).status();
    expect(s.chainId).toBe("dev");
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("gives up with `network` after the last retry, and on HTTP errors", async () => {
    const f = vi.fn(() => Promise.reject(new TypeError("fetch failed")));
    expect((await failure(createRpc("http://x", { fetch: f, retryDelaysMs: [0] }).status())).code).toBe("network");
    expect(f).toHaveBeenCalledTimes(2);
    const http = (await failure(createRpc("http://x", { fetch: () => Promise.resolve(new Response("busy", { status: 503 })), retryDelaysMs: [] }).status()));
    expect(http.code).toBe("network");
    expect(http.detail).toBe("HTTP 503");
  });

  it("never retries a broadcast", async () => {
    const f = vi.fn(() => Promise.reject(new TypeError("fetch failed")));
    const e = await failure(createRpc("http://x", { fetch: f, retryDelaysMs: [0, 0, 0] }).broadcastCommit(anyTx));
    expect(e.code).toBe("network");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("times out a request that hangs", async () => {
    const hang = (_i: RequestInfo | URL, init?: RequestInit): Promise<Response> => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => { reject(new DOMException("aborted", "AbortError")); });
    });
    const e = await failure(createRpc("http://x", { fetch: hang, timeoutMs: 10, retryDelaysMs: [] }).status());
    expect(e.code).toBe("timeout");
  });

  it("reports a commit the node gave up waiting for as a timeout (it may still land)", async () => {
    const body = { jsonrpc: "2.0", id: 1, error: { code: -32603, message: "Internal error", data: "timed out waiting for tx to be included in a block" } };
    const e = await failure(createRpc("http://x", { fetch: () => Promise.resolve(jsonResponse(body)) }).broadcastCommit(anyTx));
    expect(e.code).toBe("timeout");
    const other = { jsonrpc: "2.0", id: 1, error: { code: -32600, message: "Invalid Request", data: "" } };
    expect((await failure(createRpc("http://x", { fetch: () => Promise.resolve(jsonResponse(other)) }).broadcastCommit(anyTx))).code).toBe("unknown");
  });

  it("posts JSON-RPC 2.0", async () => {
    const rpc = replayRpc(exchanges("status"));
    await rpc.status();
    expect(rpc.sent[0]).toMatchObject({ method: "status", params: {} });
  });
});

// One unsigned [Join, Do, …] simulation per exchange, recorded from a local
// gnodev with the Warren launched (fixtures/replay-rpc.json): what the ghost
// trial sends. The reply of every message comes back, and a failure names
// the message that failed even when the log's first 300 characters do not.
describe("a replayed simulation", () => {
  const recorded = JSON.parse(readFileSync(new URL("./fixtures/replay-rpc.json", import.meta.url), "utf8")) as {
    exchanges: Record<string, Exchange[]>;
  };
  const replay = (label: string) => replayRpc(recorded.exchanges[label] ?? []);

  it("returns each message's reply text, in order", async () => {
    const s = await replay("replay").simulate(anyTx);
    expect(s.returns).toHaveLength(3);
    expect(s.returns?.[0]).toMatch(/^Welcome to the Warren, guest-abc123!/u);
    expect(s.returns?.[1]).toMatch(/^== The Commons ==/u);
    expect(s.returns?.[2]).toMatch(/^The Warden looks up from a ledger/u);
    expect(s.events.some((e) => e.kind === "world" && e.type === "Enter" && e.attrs["name"] === "guest-abc123")).toBe(true);
    expect(s.depositUgnot).toBeGreaterThan(0n);
  });

  it("names the message that failed", async () => {
    const taken = await failure(replay("replay-name-taken").simulate(anyTx));
    expect(taken).toMatchObject({ code: "world-refusal", failedMsg: 0, worldText: "the name ada is taken" });
    // the liar room's forged trace is the room's panic, at the fifth message
    const panic = await failure(replay("replay-room-panic").simulate(anyTx));
    expect(panic).toMatchObject({ code: "room-panic", failedMsg: 4 });
  });

  it("past the 300 characters the detail keeps", async () => {
    const e = await failure(replay("replay-deposit-cap").simulate(anyTx));
    expect(e).toMatchObject({ code: "deposit-cap", failedMsg: 16, bytes: 10_377 });
    expect(e.detail.length).toBeLessThanOrEqual(300);
    expect(e.detail).not.toMatch(/msg:16,success:false/u);
  });

  it("keeps the failing message when the error is marked as landed", () => {
    const e = mapChainError("/abci.StringError", "msg:0,success:true,log:,events:[]\nmsg:1,success:false,log:boom,events:[]");
    expect(e.failedMsg).toBe(1);
    expect(e.landed("h", 9).failedMsg).toBe(1);
  });
});

describe("failedMessageOf", () => {
  it("reads the first failing entry, in order", () => {
    expect(failedMessageOf("msg:0,success:false,log:x,events:[]")).toBe(0);
    expect(failedMessageOf("msg:0,success:true,log:,events:[]\nmsg:1,success:true,log:,events:[]\nmsg:2,success:false,log:y")).toBe(2);
  });

  it("ignores look-alike entries a room's text could add", () => {
    // after the real failing entry: the room's panic text, with a fake line
    expect(failedMessageOf("msg:0,success:true,log:,events:[]\nmsg:1,success:false,log:VM panic: hi\nmsg:7,success:false,log:")).toBe(1);
    // not at the start of a line, or out of order
    expect(failedMessageOf("msg:0,success:true,log:x msg:3,success:false,log:\nmsg:1,success:false,log:")).toBe(1);
    expect(failedMessageOf("msg:0,success:true,log:\nmsg:5,success:false,log:\nmsg:1,success:false,log:")).toBe(1);
  });

  it("is null when no message ran", () => {
    expect(failedMessageOf("--= Error =--\nData: std.InsufficientFundsError{}")).toBeNull();
    expect(failedMessageOf("")).toBeNull();
    expect(mapChainError("/std.InsufficientFundsError", "insufficient funds to pay for fees").failedMsg).toBeNull();
  });
});
