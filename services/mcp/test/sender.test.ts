// The sender against a fake node: what it simulates, and what it refuses
// before anything is signed. The same checks run against a real gnodev in
// test/integration/mcp.int.ts.

import { PubKeySecp256k1, ResponseDeliverTx, Tx } from "@gnolang/tm2-js-client";
import { decodeTx } from "@warren/feed";
import { WarrenTxError, fromBase64, newSessionKey, toBase64, type GasPrice, type Rpc, type SessionInfo, type TxOutcome } from "@warren/session-signer";
import { describe, expect, it } from "vitest";

import { PROBE_MAX, StopError, gasFor, grantProblem, sessionSender, simulateWithReply, stopOf, type SenderLimits } from "../src/sender.ts";

const WORLD = "gno.land/r/nym-warren001/world/v1";
const MASTER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const NOW = 1_800_000_000;
const enc = new TextEncoder();

function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}
const lenField = (no: number, b: Uint8Array): number[] => [(no << 3) | 2, ...varint(b.length), ...b];

/** A tm2 StorageDepositEvent {1 bytes_delta (zigzag), 2 fee_delta, 3 pkg_path}. */
function depositEvent(ugnot: number, bytes: number): { type_url: string; value: Uint8Array } {
  return { type_url: "/tm.StorageDepositEvent", value: Uint8Array.from([0x08, ...varint(bytes * 2), ...lenField(2, enc.encode(`${String(ugnot)}ugnot`)), ...lenField(3, enc.encode(WORLD))]) };
}

interface Fake {
  readonly rpc: Rpc;
  readonly fetch: typeof fetch;
  readonly simulated: Uint8Array[];
  readonly broadcasts: Uint8Array[];
}

function fakeNode(o: { session?: Partial<SessionInfo> | null; price?: GasPrice; chainId?: string; gasUsed?: bigint; deposit?: number; reply?: string; simError?: { type: string; log: string }; broadcastFails?: WarrenTxError[] } = {}): Fake {
  const key = newSessionKey();
  const session: SessionInfo | null =
    o.session === null
      ? null
      : { address: key.address, master: MASTER, accountNumber: "7", sequence: "3", expiresAt: NOW + 3600, spendLimit: 3_000_000n, spendPeriod: 0, spendUsed: 0n, spendReset: 0, allowPaths: [`vm/exec:${WORLD}`], ...o.session };
  const simulated: Uint8Array[] = [];
  const broadcasts: Uint8Array[] = [];
  const fails = [...(o.broadcastFails ?? [])];
  const rpc = {
    status: () => Promise.resolve({ chainId: o.chainId ?? "dev", height: 100, time: NOW }),
    session: () => Promise.resolve(session),
    gasPrice: () => Promise.resolve(o.price ?? { gas: 1000n, amount: 2n }),
    broadcastCommit: (b: Uint8Array): Promise<TxOutcome> => {
      broadcasts.push(b);
      const f = fails.shift();
      if (f) return Promise.reject(f);
      return Promise.resolve({ hash: "aGFzaA==", height: 101, returns: [o.reply ?? "ok"], events: [], gasUsed: 7_000_000n, gasWanted: 8_400_000n, feeUgnot: 16_800n, depositUgnot: BigInt(o.deposit ?? 0) });
    },
  } as unknown as Rpc;
  const doFetch = ((_url: string, init: { body: string }) => {
    const req = JSON.parse(init.body) as { params: { path: string; data: string } };
    expect(req.params.path).toBe(".app/simulate");
    simulated.push(fromBase64(req.params.data));
    if (o.simError) {
      return Promise.resolve(new Response(JSON.stringify({ result: { response: { ResponseBase: { Error: { "@type": o.simError.type }, Log: o.simError.log } } } })));
    }
    const value = ResponseDeliverTx.encode({
      response_base: { data: enc.encode(`(${JSON.stringify(o.reply ?? "You look around.")} string)\n\n`), events: o.deposit ? [depositEvent(o.deposit, 763)] : [], log: "", info: "" },
      gas_wanted: 0n,
      gas_used: o.gasUsed ?? 7_000_000n,
    }).finish();
    return Promise.resolve(new Response(JSON.stringify({ result: { response: { ResponseBase: { Error: null }, Value: toBase64(value) } } })));
  }) as unknown as typeof fetch;
  // The fake session must belong to the sender's key: build the sender with `key`.
  (rpc as unknown as { key: typeof key }).key = key;
  return { rpc, fetch: doFetch, simulated, broadcasts };
}

function senderFor(f: Fake, limits: SenderLimits = { maxDepositUgnot: 300_000n, maxFeeUgnot: 50_000n }, chainId = "dev") {
  const key = (f.rpc as unknown as { key: { priv: Uint8Array; pub: Uint8Array } }).key;
  return sessionSender({ rpc: f.rpc, rpcUrl: "http://127.0.0.1:1", chainId, master: MASTER, world: WORLD, key, limits, memo: "warren-mcp: declared AI resident", now: () => NOW, fetch: f.fetch });
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected a rejection");
}

describe("gasFor", () => {
  it("is ceil(simulated x 1.2)", () => {
    expect(gasFor(7_000_000n)).toBe(8_400_000n);
    expect(gasFor(7_039_552n)).toBe(8_447_463n);
    expect(gasFor(1n)).toBe(2n);
  });
});

describe("preview", () => {
  it("simulates Do as the session, with the deposit cap and the memo in the tx, and returns the world's answer", async () => {
    const f = fakeNode({ deposit: 76_300, reply: "You stand in the Commons." });
    const s = senderFor(f);
    const pv = await s.preview("talk to warden");
    expect(pv.reply).toBe("You stand in the Commons.");
    expect(pv.gasSimulated).toBe(7_000_000n);
    expect(pv.gasWanted).toBe(8_400_000n);
    expect(pv.feeUgnot).toBe(16_800n);
    expect(pv.depositUgnot).toBe(76_300n);
    expect(f.broadcasts).toHaveLength(0);

    const raw = f.simulated[0] ?? new Uint8Array();
    const { msgs, memo } = decodeTx(raw);
    expect(memo).toBe("warren-mcp: declared AI resident");
    expect(msgs).toEqual([{ kind: "call", caller: MASTER, pkgPath: WORLD, func: "Do", args: ["talk to warden"], send: "", maxDeposit: "300000ugnot" }]);
    const tx = Tx.decode(raw);
    const sig = tx.signatures[0];
    expect(sig?.session_addr).toBe(s.sessionAddress);
    expect(PubKeySecp256k1.decode(sig?.pub_key?.value ?? new Uint8Array()).key).toEqual((f.rpc as unknown as { key: { pub: Uint8Array } }).key.pub);
    // The probe: what the fee cap can buy (50,000 ugnot at 2 per 1000 gas = 25M), under PROBE_MAX.
    expect(tx.fee?.gas_wanted).toBe(25_000_000n);
    expect(tx.fee?.gas_wanted).toBeLessThan(PROBE_MAX);
  });

  it("refuses a deposit over the cap, a fee over the cap, and a command the allowance cannot pay", async () => {
    const big = await rejection(senderFor(fakeNode({ deposit: 76_300 }), { maxDepositUgnot: 50_000n, maxFeeUgnot: 50_000n }).preview("talk to warden"));
    expect(big).toBeInstanceOf(WarrenTxError);
    expect((big as WarrenTxError).code).toBe("deposit-cap");
    expect((big as WarrenTxError).message).toMatch(/0\.0763 GNOT of deposit, over this server's cap of 0\.05 GNOT/u);

    const fee = await rejection(senderFor(fakeNode({ gasUsed: 30_000_000n }), { maxDepositUgnot: 300_000n, maxFeeUgnot: 50_000n }).preview("look"));
    expect((fee as WarrenTxError).code).toBe("price-spike");

    const poor = await rejection(senderFor(fakeNode({ deposit: 76_300, session: { spendLimit: 20_000n } })).preview("talk to warden"));
    expect(poor).toBeInstanceOf(StopError);
    expect((poor as StopError).reason).toBe("spend-limit");
  });

  it("stops before simulating when the session is gone, expired, spent, on another chain, or gas spikes", async () => {
    const cases: [Fake, string][] = [
      [fakeNode({ session: null }), "session-missing"],
      [fakeNode({ session: { expiresAt: NOW - 1 } }), "session-expired"],
      [fakeNode({ session: { spendLimit: 3_000_000n, spendUsed: 2_999_000n } }), "spend-limit"],
      [fakeNode({ chainId: "gnoland-1" }), "wrong-chain"],
    ];
    for (const [f, reason] of cases) {
      const e = await rejection(senderFor(f).preview("look"));
      expect(stopOf(e)?.reason).toBe(reason);
      expect(f.simulated).toHaveLength(0);
    }
    const spike = fakeNode({ price: { gas: 1000n, amount: 50n } });
    expect(((await rejection(senderFor(spike).preview("look"))) as WarrenTxError).code).toBe("price-spike");
    expect(spike.simulated).toHaveLength(0);
  });

  it("maps a refused simulation to the session-signer's codes", async () => {
    const f = fakeNode({ simError: { type: "/std.SessionNotAllowedError", log: "msg not permitted by session AllowPaths" } });
    const e = await rejection(senderFor(f).preview("look"));
    expect((e as WarrenTxError).code).toBe("not-allowed");
    expect(stopOf(e)?.reason).toBe("not-allowed");
  });
});

describe("the grant", () => {
  const narrow: SessionInfo = {
    address: "g1wgajj7e2j64zy3j2uq49dq5fw6ad7uhhqj6jn6", master: MASTER, accountNumber: "7", sequence: "3", expiresAt: NOW + 86_400,
    spendLimit: 3_000_000n, spendPeriod: 0, spendUsed: 0n, spendReset: 0, allowPaths: [`vm/exec:${WORLD}`],
  };
  const problem = (o: Partial<SessionInfo>): string | null => grantProblem({ ...narrow, ...o }, WORLD, NOW);

  it("accepts the grant setup prints: the world realm alone, at most 7 days, at most 10 GNOT", () => {
    expect(problem({})).toBeNull();
    expect(problem({ expiresAt: NOW + 7 * 86_400 })).toBeNull();
    // gnokey counts -expires-at from its own clock: a few minutes of skew pass.
    expect(problem({ expiresAt: NOW + 7 * 86_400 + 300 })).toBeNull();
    expect(problem({ spendLimit: 10_000_000n })).toBeNull();
    expect(problem({ spendLimit: 1_000_000n, spendPeriod: 86_400, expiresAt: NOW + 3 * 86_400 })).toBeNull();
  });

  it("refuses any other path, no expiry or one past 7 days, and more than 10 GNOT over its life", () => {
    expect(problem({ allowPaths: ["*"] })).toMatch(/may call \*; this server signs only under a grant for vm\/exec:gno\.land\/r\/nym-warren001\/world\/v1 alone/u);
    expect(problem({ allowPaths: [`vm/exec:${WORLD}`, "bank/send"] })).toMatch(/may call vm\/exec:.*, bank\/send/u);
    expect(problem({ allowPaths: ["vm/exec:gno.land/r/someone/else"] })).toMatch(/alone/u);
    expect(problem({ allowPaths: [] })).toMatch(/may call nothing listed/u);
    expect(problem({ expiresAt: 0 })).toMatch(/never expires/u);
    expect(problem({ expiresAt: NOW + 30 * 86_400 })).toMatch(/more than 7 days from now/u);
    expect(problem({ spendLimit: 10_000_001n })).toMatch(/could spend up to 10000001 ugnot before it expires; this server signs only under a grant of at most 10000000 ugnot \(10 GNOT\)/u);
    // 2 GNOT a day for 7 days refills six or seven times: up to 16 GNOT.
    expect(problem({ spendLimit: 2_000_000n, spendPeriod: 86_400, expiresAt: NOW + 7 * 86_400 })).toMatch(/could spend up to 16000000 ugnot/u);
  });

  it("is checked on every read of the session, so status, look and do all refuse before simulating", async () => {
    for (const session of [{ allowPaths: ["*"] }, { expiresAt: 0 }, { spendLimit: 50_000_000n }]) {
      const f = fakeNode({ session });
      const e = await rejection(senderFor(f).preview("look"));
      expect(stopOf(e)?.reason).toBe("grant-too-wide");
      expect((e as StopError).message).toMatch(/^Not signing: .* Revoke it and grant the one `warren-mcp setup` prints\.$/u);
      expect(f.simulated).toHaveLength(0);
      expect(stopOf(await rejection(senderFor(f).budget()))?.reason).toBe("grant-too-wide");
    }
  });
});

describe("act", () => {
  it("signs with the session's account and session_addr, gas from the simulation, and sends once", async () => {
    const f = fakeNode({ deposit: 1_000 });
    const s = senderFor(f);
    const r = await s.act("'hello");
    expect(r.hash).toBe("aGFzaA==");
    expect(f.broadcasts).toHaveLength(1);
    const tx = Tx.decode(f.broadcasts[0] ?? new Uint8Array());
    expect(tx.fee?.gas_wanted).toBe(8_400_000n);
    expect(tx.fee?.gas_fee).toBe("16800ugnot");
    expect(tx.signatures[0]?.session_addr).toBe(s.sessionAddress);
    expect(tx.signatures[0]?.signature.length).toBe(64);
    expect(decodeTx(f.broadcasts[0] ?? new Uint8Array()).msgs[0]).toMatchObject({ func: "Do", args: ["'hello"], maxDeposit: "300000ugnot" });
  });

  it("re-reads the session and tries once more when out of step, never after the tx landed", async () => {
    const f = fakeNode({ broadcastFails: [new WarrenTxError({ code: "sequence", message: "out of step" })] });
    await senderFor(f).act("look");
    expect(f.broadcasts).toHaveLength(2);
    const landed = fakeNode({ broadcastFails: [new WarrenTxError({ code: "sequence", message: "out of step", hash: "eA==", height: 5 })] });
    await expect(senderFor(landed).act("look")).rejects.toThrow(/out of step/u);
    expect(landed.broadcasts).toHaveLength(1);
  });
});

describe("simulateWithReply", () => {
  it("reports a node it cannot reach as a network error", async () => {
    const down = (() => Promise.reject(new Error("ECONNREFUSED"))) as unknown as typeof fetch;
    const e = await rejection(simulateWithReply("http://127.0.0.1:1", new Uint8Array([1]), down));
    expect((e as WarrenTxError).code).toBe("network");
  });
});
