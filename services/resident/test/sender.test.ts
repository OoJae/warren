import { WarrenTxError, type GasPrice, type SessionInfo } from "@warren/session-signer";
import { describe, expect, it } from "vitest";

import { PROBE_MAX, StopError, gasFor, paidFee, residentSender, stopOf, type Sender } from "../src/chain/sender.ts";
import { MASTER, SESSION_KEY, WORLD, decodeTx, fakeRpc, outcome, session, sim, type DecodedTx } from "./helpers.ts";

const NOW = 1_800_000_000;

interface Rig {
  readonly sender: Sender;
  readonly simulated: DecodedTx[];
  readonly sent: DecodedTx[];
}

function rig(o: {
  session?: SessionInfo | null | (() => SessionInfo | null);
  chainId?: string;
  price?: GasPrice;
  simulate?: (tx: DecodedTx) => Promise<ReturnType<typeof sim>>;
  broadcast?: (tx: DecodedTx, n: number) => Promise<ReturnType<typeof outcome>>;
  maxFeeUgnot?: bigint;
} = {}): Rig {
  const simulated: DecodedTx[] = [];
  const sent: DecodedTx[] = [];
  const rpc = fakeRpc({
    status: () => Promise.resolve({ chainId: o.chainId ?? "dev", height: 500, time: NOW }),
    session: () => {
      const s = o.session === undefined ? session() : typeof o.session === "function" ? o.session() : o.session;
      return Promise.resolve(s);
    },
    gasPrice: () => Promise.resolve(o.price ?? { gas: 1000n, amount: 1n }),
    simulate: (bytes) => {
      const tx = decodeTx(bytes);
      simulated.push(tx);
      return o.simulate ? o.simulate(tx) : Promise.resolve(sim(7_000_000n));
    },
    broadcastCommit: (bytes) => {
      const tx = decodeTx(bytes);
      sent.push(tx);
      return o.broadcast ? o.broadcast(tx, sent.length) : Promise.resolve(outcome({ returns: ["You say: hello"] }));
    },
  });
  const sender = residentSender({
    rpc, chainId: "dev", master: MASTER, world: WORLD, key: SESSION_KEY,
    limits: { maxDepositUgnot: 100_000n, maxFeeUgnot: o.maxFeeUgnot ?? 50_000n }, now: () => NOW,
  });
  return { sender, simulated, sent };
}

describe("gas sizing", () => {
  it("wants exactly ceil(simulated x 1.2)", () => {
    expect(gasFor(7_000_000n)).toBe(8_400_000n);
    expect(gasFor(6_543_211n)).toBe(7_851_854n); // 7851853.2 rounds up
    expect(gasFor(10n)).toBe(12n);
    expect(gasFor(1_000_000_000n)).toBe(100_000_000n); // the chain's own ceiling
  });
});

describe("the resident's sender", () => {
  it("simulates unsigned, then signs one Do with the session key: gas x1.2, a small max_deposit, session_addr set", async () => {
    const r = rig({ simulate: () => Promise.resolve(sim(6_543_211n)) });
    const receipt = await r.sender.act("say hello");

    expect(r.simulated).toHaveLength(1);
    const probe = r.simulated[0];
    expect(probe?.gasWanted).toBe(50_000_000n); // min(60M, what the 50000 ugnot fee ceiling buys)
    expect(probe?.calls[0]).toMatchObject({ caller: MASTER, pkg_path: WORLD, func: "Do", args: ["say hello"], max_deposit: "100000ugnot", send: "" });

    expect(r.sent).toHaveLength(1);
    const tx = r.sent[0];
    expect(tx?.gasWanted).toBe(7_851_854n);
    expect(tx?.gasFee).toBe("7852ugnot"); // 1 ugnot per 1000 gas, rounded up
    expect(tx?.calls).toHaveLength(1);
    expect(tx?.calls[0]).toMatchObject({ caller: MASTER, pkg_path: WORLD, func: "Do", args: ["say hello"], max_deposit: "100000ugnot", send: "" });
    expect(tx?.sessionAddr).toBe(SESSION_KEY.address);
    expect(Buffer.from(tx?.pub ?? []).equals(Buffer.from(SESSION_KEY.pub))).toBe(true);

    expect(receipt).toMatchObject({ command: "say hello", reply: "You say: hello", gasSimulated: 6_543_211n, gasWanted: 7_851_854n });
    expect(r.sender.sessionAddress).toBe(SESSION_KEY.address);
  });

  it("never probes beyond what the allowance can pay", async () => {
    const r = rig({ session: session({ spendUsed: 1_980_000n, spendReset: NOW - 100 }) }); // 20000 ugnot left
    await r.sender.act("look");
    expect(r.simulated[0]?.gasWanted).toBe(20_000_000n);
    expect(PROBE_MAX).toBe(60_000_000n);
  });

  it("stops cleanly when the session has expired, was revoked, or is on another chain", async () => {
    await expect(rig({ session: session({ expiresAt: NOW - 1 }) }).sender.act("look")).rejects.toMatchObject({ name: "StopError", reason: "session-expired" });
    await expect(rig({ session: null }).sender.act("look")).rejects.toMatchObject({ reason: "session-missing" });
    await expect(rig({ session: session({ master: "g1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq" }) }).sender.budget()).rejects.toMatchObject({ reason: "session-missing" });
    await expect(rig({ chainId: "gnoland-1" }).sender.act("look")).rejects.toMatchObject({ reason: "wrong-chain" });
  });

  it("stops when the allowance cannot pay for a command, before simulating", async () => {
    const r = rig({ session: session({ spendUsed: 1_996_000n, spendReset: NOW - 100 }) }); // 4000 ugnot: less than 5M gas
    await expect(r.sender.act("look")).rejects.toMatchObject({ reason: "spend-limit" });
    expect(r.simulated).toHaveLength(0);
    // ...and when what is left cannot pay this command's fee.
    const r2 = rig({ session: session({ spendUsed: 1_992_000n, spendReset: NOW - 100 }), simulate: () => Promise.resolve(sim(7_000_000n)) });
    await expect(r2.sender.act("look")).rejects.toMatchObject({ reason: "spend-limit" });
    expect(r2.sent).toHaveLength(0);
  });

  it("calls the allowance spent when a command runs out of the gas that is all it can buy", async () => {
    // 7700 ugnot left: a 7.7M-gas probe; the say needs 11.5M. Nothing is sent; this is the allowance, not a failed command.
    const outOfGas = (): Promise<never> => Promise.reject(new WarrenTxError({ code: "out-of-gas", message: "out of gas" }));
    const r = rig({ session: session({ spendUsed: 1_992_300n, spendReset: NOW - 100 }), simulate: outOfGas });
    const e = await r.sender.act("say hello there").then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(StopError);
    expect(e).toMatchObject({ reason: "spend-limit", message: expect.stringContaining("cannot pay for this command: it needs more gas than that buys") as unknown });
    expect(r.simulated[0]?.gasWanted).toBe(7_700_000n);
    expect(r.sent).toHaveLength(0);
    // With the allowance full, out of gas at the largest probe is the command's own trouble: passed on as it is.
    const r2 = rig({ simulate: outOfGas });
    await expect(r2.sender.act("say hello there")).rejects.toMatchObject({ code: "out-of-gas" });
  });

  it("a spent allowance resets with its period", async () => {
    const r = rig({ session: session({ spendUsed: 2_000_000n, spendReset: NOW - 90_000, spendPeriod: 86_400 }) });
    const b = await r.sender.budget();
    expect(b.left).toBe(2_000_000n);
    expect(b.height).toBe(500);
  });

  it("refuses a fee above the ceiling and a deposit above the cap, without sending", async () => {
    const r = rig({ simulate: () => Promise.resolve(sim(45_000_000n)) }); // 54M gas: 54000 ugnot > 50000
    await expect(r.sender.act("look")).rejects.toMatchObject({ code: "price-spike" });
    const r2 = rig({ simulate: () => Promise.resolve(sim(7_000_000n, 150_000n)) });
    await expect(r2.sender.act("say hi")).rejects.toMatchObject({ code: "deposit-cap" });
    const r3 = rig({ price: { gas: 1000n, amount: 50n } });
    await expect(r3.sender.act("look")).rejects.toMatchObject({ code: "price-spike" });
    expect([...r.sent, ...r2.sent, ...r3.sent]).toHaveLength(0);
  });

  it("passes a world refusal through as it is (the loop journals it)", async () => {
    const refusal = new WarrenTxError({ code: "world-refusal", message: "The world said no.", worldText: "warren: a session key cannot do this; sign with your main key" });
    const r = rig({ simulate: () => Promise.reject(refusal) });
    await expect(r.sender.act("give lamp to ada")).rejects.toBe(refusal);
    expect(r.sent).toHaveLength(0);
    expect(stopOf(refusal)).toBeNull();
  });

  it("a command that landed and failed in its block paid its fee: the sender says how much", async () => {
    const failed = new WarrenTxError({ code: "out-of-gas", message: "out of gas", hash: "aGFzaA==", height: 9 });
    const r = rig({ simulate: () => Promise.resolve(sim(10_000_000n)), broadcast: () => Promise.reject(failed) });
    const e: unknown = await r.sender.act("look").then(() => null, (x: unknown) => x);
    expect(e).toBe(failed);
    expect(paidFee(e)).toBe(12_000n); // 12M gas wanted at 1 ugnot per 1000 gas
    // Refused before any block: nothing paid.
    const refusal = new WarrenTxError({ code: "world-refusal", message: "no" });
    const r2 = rig({ simulate: () => Promise.reject(refusal) });
    expect(paidFee(await r2.sender.act("look").then(() => null, (x: unknown) => x))).toBe(0n);
  });

  it("maps the chain's session errors to a stop", () => {
    for (const code of ["session-expired", "spend-limit", "not-allowed", "session-missing", "insufficient-funds"] as const) {
      expect(stopOf(new WarrenTxError({ code, message: "x" }))?.reason).toBe(code);
    }
    expect(stopOf(new WarrenTxError({ code: "out-of-gas", message: "x" }))).toBeNull();
    expect(stopOf(new StopError("spend-limit", "x"))?.reason).toBe("spend-limit");
    expect(stopOf(new Error("x"))).toBeNull();
  });

  it("rereads the session once when its sequence moved, and signs with the new one", async () => {
    let seq = 3;
    const r = rig({
      session: () => session({ sequence: String(seq) }),
      broadcast: (_tx, n) => {
        if (n === 1) {
          seq = 4;
          return Promise.reject(new WarrenTxError({ code: "sequence", message: "out of step" }));
        }
        return Promise.resolve(outcome());
      },
    });
    await r.sender.act("look");
    expect(r.sent).toHaveLength(2);
    // Different signatures: the second was signed over sequence 4.
    expect(Buffer.from(r.sent[0]?.signature ?? []).equals(Buffer.from(r.sent[1]?.signature ?? []))).toBe(false);
  });

  it("probes any world function without sending", async () => {
    const r = rig({ simulate: () => Promise.reject(new WarrenTxError({ code: "world-refusal", message: "no", worldText: "warren: a session key cannot do this; sign with your main key" })) });
    await expect(r.sender.probe("Leave", [])).rejects.toMatchObject({ code: "world-refusal" });
    expect(r.simulated[0]?.calls[0]).toMatchObject({ func: "Leave", args: [] });
    expect(r.sent).toHaveLength(0);
  });
});
