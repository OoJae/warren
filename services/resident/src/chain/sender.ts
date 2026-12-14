// The resident's only transaction: world.Do(command), signed by the
// session key. Built on @warren/session-signer's primitives (sign bytes,
// unsigned simulation, broadcast without resend, chain error mapping), with
// the resident's own, tighter sizing:
//
//   1. read the session: refuse locally once it has expired or its allowance
//      can no longer pay (a StopError: the bot stops cleanly);
//   2. simulate, unsigned, with a probe the allowance and the fee ceiling
//      can pay for; a refusal here costs nothing;
//   3. gas wanted = ceil(simulated x 1.2), the fee at the chain's price,
//      refused above the fee ceiling; max_deposit is the resident's small
//      cap, so a room can never make the bot pay more storage than that.
//      Given a spend ceiling for this one command (what is left of its
//      pool today), the fee must be below it and max_deposit is cut to
//      what remains, so the chain itself holds fee + deposit under it;
//   4. sign with the session account's number and sequence, set
//      session_addr, broadcast once (a lost answer is looked up by hash,
//      never resent).

import {
  GAS_MAX, MAX_PRICE_MULTIPLE, WarrenTxError, addressFromPubKey, allowanceLeft, broadcast, feeFor, gnot, priceMultiple, probeGas,
  signTx, unsignedTx, type AdenaMessage, type GasPrice, type Rpc, type SessionInfo, type Simulation, type UnsignedTx,
} from "@warren/session-signer";

/** gas wanted = ceil(simulated x 1.2). */
export function gasFor(simulated: bigint): bigint {
  const g = (simulated * 12n + 9n) / 10n;
  return g > GAS_MAX ? GAS_MAX : g;
}

/** The largest probe a simulation runs with (no launch command used more than 20M). */
export const PROBE_MAX = 60_000_000n;
/** Below this the allowance cannot pay for any command (a look is ~6.5M gas). */
export const PROBE_MIN = 5_000_000n;

export type StopReason = "session-expired" | "session-missing" | "spend-limit" | "not-allowed" | "insufficient-funds" | "wrong-chain";

/**
 * A command that would cost more than the spend ceiling it was given (what
 * is left of its pool today). Nothing was signed; not a failure.
 */
export class OverBudget extends Error {
  override readonly name = "OverBudget";
  /** What the command would cost at most (fee plus simulated deposit). */
  readonly needUgnot: bigint;
  readonly ceilingUgnot: bigint;
  constructor(needUgnot: bigint, ceilingUgnot: bigint) {
    super(`that command would cost up to ${gnot(needUgnot)} GNOT, over the ${gnot(ceilingUgnot)} GNOT its pool has left now`);
    this.needUgnot = needUgnot;
    this.ceilingUgnot = ceilingUgnot;
  }
}

export interface ActOptions {
  /** The most this command may cost, fee and storage deposit together (ugnot). */
  readonly maxSpendUgnot?: bigint;
}

/** The bot must stop: the session is over or cannot pay. Not a failure of one command. */
export class StopError extends Error {
  override readonly name = "StopError";
  readonly reason: StopReason;
  constructor(reason: StopReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

export interface SenderLimits {
  /** max_deposit on every Do: the most storage one command may pay for (ugnot). */
  readonly maxDepositUgnot: bigint;
  /** The most one command may pay in fees (ugnot). */
  readonly maxFeeUgnot: bigint;
}

export interface SenderOptions {
  readonly rpc: Rpc;
  readonly chainId: string;
  /** The operator's account: the caller of every Do. */
  readonly master: string;
  readonly world: string;
  /** The session key. Kept in this closure; never logged. */
  readonly key: { readonly priv: Uint8Array; readonly pub: Uint8Array };
  readonly limits: SenderLimits;
  readonly memo?: string;
  /** Unix seconds, local clock (tests replace it). */
  readonly now?: () => number;
}

/** The session as the bot sees it before an action. */
export interface Budget {
  readonly session: SessionInfo;
  /** What the session may still spend now (ugnot). */
  readonly left: bigint;
  /** Chain time, or the local clock if that is later (expiry is judged by the next block's time). */
  readonly now: number;
  /** The latest block height. */
  readonly height: number;
}

export interface Receipt {
  readonly command: string;
  /** What the world answered (untrusted text: rooms write part of it). */
  readonly reply: string;
  readonly hash: string;
  readonly height: number;
  readonly gasSimulated: bigint;
  readonly gasWanted: bigint;
  readonly gasUsed: bigint | null;
  readonly feeUgnot: bigint;
  readonly depositUgnot: bigint;
}

export interface Sender {
  /** The session key's address (what DeclareResident names). */
  readonly sessionAddress: string;
  readonly master: string;
  /** Reads the session; throws StopError if it is gone, expired or cannot pay for a command. */
  budget(): Promise<Budget>;
  /** Simulates Do(command) as the session; throws WarrenTxError on refusal, StopError when the session cannot go on. */
  simulate(command: string): Promise<{ sim: Simulation; price: GasPrice; budget: Budget }>;
  /** Simulates, sizes and sends Do(command); throws OverBudget, before signing, if it would cost more than maxSpendUgnot. */
  act(command: string, opts?: ActOptions): Promise<Receipt>;
  /** Simulates any world function as the session, without sending (for checks such as a master-only refusal). */
  probe(func: string, args: readonly string[]): Promise<Simulation>;
}

const STOP_CODES: Readonly<Record<string, StopReason>> = {
  "session-expired": "session-expired",
  "session-missing": "session-missing",
  "spend-limit": "spend-limit",
  "not-allowed": "not-allowed",
  "insufficient-funds": "insufficient-funds",
};

// The fee each failed command paid when its transaction landed in a block and
// failed there (the chain keeps the fee; it stores nothing, so no deposit).
const feesPaid = new WeakMap<object, bigint>();

/** What a command that failed inside a block paid in fees (0 if it never reached a block). */
export function paidFee(e: unknown): bigint {
  return typeof e === "object" && e !== null ? feesPaid.get(e) ?? 0n : 0n;
}

/** Note the fee a failed command's transaction paid in its block (a Sender does this before it throws). */
export function notePaidFee(e: object, feeUgnot: bigint): void {
  feesPaid.set(e, feeUgnot);
}

/** The StopError a chain refusal means, if it means the session cannot go on. */
export function stopOf(e: unknown): StopError | null {
  if (e instanceof StopError) return e;
  if (e instanceof WarrenTxError) {
    const r = STOP_CODES[e.code];
    if (r !== undefined) return new StopError(r, e.message);
  }
  return null;
}

export function residentSender(o: SenderOptions): Sender {
  const sessionAddress = addressFromPubKey(o.key.pub);
  const nowLocal = o.now ?? ((): number => Math.floor(Date.now() / 1000));
  const memo = o.memo ?? "";
  function build(func: string, args: readonly string[], gasWanted: bigint, feeUgnot: bigint, maxDepositUgnot = o.limits.maxDepositUgnot): UnsignedTx {
    if (maxDepositUgnot < 1n) throw new RangeError("max_deposit must be at least 1ugnot (an empty one means no cap at all)");
    const msg: AdenaMessage = {
      type: "/vm.m_call",
      value: { caller: o.master, send: "", max_deposit: `${maxDepositUgnot.toString()}ugnot`, pkg_path: o.world, func, args: [...args] },
    };
    return { msgs: [msg], gasWanted, feeUgnot, memo };
  }

  async function budget(): Promise<Budget> {
    const [s, st] = await Promise.all([o.rpc.session(o.master, sessionAddress), o.rpc.status()]);
    if (st.chainId !== o.chainId) throw new StopError("wrong-chain", `The node is on ${st.chainId}, not ${o.chainId}.`);
    if (!s || s.master !== o.master) throw new StopError("session-missing", "The session was revoked or never created on this network.");
    const now = Math.max(st.time, nowLocal());
    if (s.expiresAt > 0 && now >= s.expiresAt) {
      throw new StopError("session-expired", `The session expired at ${new Date(s.expiresAt * 1000).toISOString()}.`);
    }
    return { session: s, left: allowanceLeft(s, now), now, height: st.height };
  }

  async function price(): Promise<GasPrice> {
    const p = await o.rpc.gasPrice();
    if (priceMultiple(p) > MAX_PRICE_MULTIPLE) {
      throw new WarrenTxError({ code: "price-spike", action: "retry", message: "Gas is far above its usual price; not sending now.", detail: `${p.amount.toString()}ugnot/${p.gas.toString()}gas` });
    }
    return p;
  }

  async function simulateWith(func: string, args: readonly string[], b: Budget, p: GasPrice): Promise<Simulation> {
    const byAllowance = probeGas(b.left, p);
    const byCeiling = probeGas(o.limits.maxFeeUgnot, p);
    let gas = PROBE_MAX;
    if (byCeiling < gas) gas = byCeiling;
    if (byAllowance < gas) gas = byAllowance;
    if (byAllowance < PROBE_MIN) {
      throw new StopError("spend-limit", `What is left of the session's allowance (${gnot(b.left)} GNOT) cannot pay for a command.`);
    }
    const capped = byAllowance < PROBE_MAX && byAllowance <= byCeiling;
    const spent = (): StopError =>
      new StopError("spend-limit", `What is left of the session's allowance (${gnot(b.left)} GNOT) cannot pay for this command: it needs more gas than that buys.`);
    try {
      return await o.rpc.simulate(unsignedTx(build(func, args, gas, feeFor(gas, p) || 1n), o.key.pub, sessionAddress));
    } catch (e) {
      // The probe's own fee counts against the allowance in simulation: try
      // once more with a small probe before calling the allowance spent.
      if (e instanceof WarrenTxError && e.code === "spend-limit" && gas > PROBE_MIN * 4n) {
        const small = PROBE_MIN * 4n;
        return await o.rpc.simulate(unsignedTx(build(func, args, small, feeFor(small, p) || 1n), o.key.pub, sessionAddress));
      }
      // Out of gas with all the gas the allowance can buy: the allowance is
      // what is short, not the command (a stop, or a rest until it refills).
      if (e instanceof WarrenTxError && e.code === "out-of-gas" && capped) throw spent();
      throw e;
    }
  }

  async function simulate(command: string): Promise<{ sim: Simulation; price: GasPrice; budget: Budget }> {
    const b = await budget();
    const p = await price();
    return { sim: await simulateWith("Do", [command], b, p), price: p, budget: b };
  }

  async function act(command: string, opts: ActOptions = {}): Promise<Receipt> {
    const { sim, price: p, budget: b } = await simulate(command);
    const gasWanted = gasFor(sim.gasUsed);
    const fee = feeFor(gasWanted, p) || 1n;
    if (fee > o.limits.maxFeeUgnot) {
      throw new WarrenTxError({ code: "price-spike", action: "retry", message: `That command would cost ${gnot(fee)} GNOT in fees, over the resident's ${gnot(o.limits.maxFeeUgnot)} GNOT ceiling.`, detail: `fee=${fee.toString()}` });
    }
    if (sim.depositUgnot > o.limits.maxDepositUgnot) {
      // The chain refuses this itself (max_deposit); this only says why sooner.
      throw new WarrenTxError({ code: "deposit-cap", message: "That command would store more than the resident's deposit cap.", ugnot: sim.depositUgnot });
    }
    // This command's own ceiling: the fee must leave at least 1ugnot of it, and
    // max_deposit is what remains, so fee + whatever the block stores <= ceiling.
    let maxDeposit = o.limits.maxDepositUgnot;
    const ceiling = opts.maxSpendUgnot;
    if (ceiling !== undefined) {
      if (fee >= ceiling || fee + sim.depositUgnot > ceiling) throw new OverBudget(fee + sim.depositUgnot, ceiling);
      if (ceiling - fee < maxDeposit) maxDeposit = ceiling - fee;
    }
    if (b.left < fee + sim.depositUgnot) {
      throw new StopError("spend-limit", `What is left of the session's allowance (${gnot(b.left)} GNOT) cannot pay for this command (${gnot(fee + sim.depositUgnot)} GNOT).`);
    }
    const sendWith = async (s: SessionInfo): Promise<Receipt> => {
      const bytes = signTx(build("Do", [command], gasWanted, fee, maxDeposit), o.key, { chainId: o.chainId, accountNumber: s.accountNumber, sequence: s.sequence }, sessionAddress);
      let out;
      try {
        out = await broadcast(o.rpc, bytes);
      } catch (e) {
        if (e instanceof WarrenTxError && e.hash !== null) notePaidFee(e, fee);
        throw e;
      }
      return {
        command, reply: out.returns[0] ?? "", hash: out.hash, height: out.height,
        gasSimulated: sim.gasUsed, gasWanted, gasUsed: out.gasUsed, feeUgnot: out.feeUgnot ?? fee, depositUgnot: out.depositUgnot,
      };
    };
    try {
      return await sendWith(b.session);
    } catch (e) {
      // Out of step (another process used the session): reread it and try once more.
      if (e instanceof WarrenTxError && e.code === "sequence" && e.hash === null) return await sendWith((await budget()).session);
      throw e;
    }
  }

  async function probe(func: string, args: readonly string[]): Promise<Simulation> {
    const b = await budget();
    return simulateWith(func, args, b, await price());
  }

  return { sessionAddress, master: o.master, budget, simulate, act, probe };
}
