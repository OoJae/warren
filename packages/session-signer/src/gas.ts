// Gas sizing and the deposit cap (docs/design-web.md §3.8 steps 4–5, §4.5).

import type { AdenaMessage, GasPrice } from "./types.ts";

/** Every MsgCall Warren builds carries this cap (design-core §9.7, Known costs). */
export const MAX_DEPOSIT = "500000ugnot";
export const MAX_DEPOSIT_UGNOT = 500_000n;
/** A simulated deposit above this (3 KB, more than a normal reward) asks first. */
export const DEPOSIT_CONFIRM_UGNOT = 300_000n;

export const GAS_MIN = 2_000_000n;
export const GAS_MAX = 100_000_000n;
export const GAS_PROBE_MAX = 80_000_000n;
/** The chain's price floor: 1 ugnot per 1000 gas. */
export const DEFAULT_GAS_PRICE: GasPrice = { gas: 1000n, amount: 1n };
/** A gas price above this many times the floor is refused, not paid (a spike, or a node that lies). */
export const MAX_PRICE_MULTIPLE = 10n;
/** The most one command signed by a session may pay in fees: 0.25 GNOT. */
export const SESSION_FEE_CEILING = 250_000n;
/** The most one command signed by a key that is its own master (a burner) may pay in fees: 1 GNOT. */
export const MASTER_FEE_CEILING = 1_000_000n;

/** How many times the floor `p` is, rounded up (1 at the floor, 0 for a free price). */
export function priceMultiple(p: GasPrice): bigint {
  if (p.gas <= 0n || p.amount <= 0n) return 0n;
  const num = p.amount * DEFAULT_GAS_PRICE.gas;
  const den = p.gas * DEFAULT_GAS_PRICE.amount;
  return (num + den - 1n) / den;
}

/** gasWanted = clamp(ceil(used × 1.2) + 500k, 2M, 100M). */
export function gasWantedFor(used: bigint): bigint {
  const g = (used * 12n + 9n) / 10n + 500_000n;
  return g < GAS_MIN ? GAS_MIN : g > GAS_MAX ? GAS_MAX : g;
}

/** The probe a simulation runs with: min(80M, what the allowance left can buy). */
export function probeGas(allowanceLeftUgnot: bigint | null, price: GasPrice = DEFAULT_GAS_PRICE): bigint {
  if (allowanceLeftUgnot === null || price.amount <= 0n) return GAS_PROBE_MAX;
  const affordable = (allowanceLeftUgnot * price.gas) / price.amount;
  return affordable < GAS_PROBE_MAX ? affordable : GAS_PROBE_MAX;
}

/** A world call, shaped as Adena takes it. Empty coin fields are "", never []. */
export function callMessage(
  master: string, worldPath: string, func: string, args: readonly string[], send = "",
): AdenaMessage {
  return {
    type: "/vm.m_call",
    value: { caller: master, send, max_deposit: MAX_DEPOSIT, pkg_path: worldPath, func, args: [...args] },
  };
}

/** Allowance left now: spend_limit − (period elapsed ? 0 : spend_used); never negative. */
export function allowanceLeft(
  s: { spendLimit: bigint; spendPeriod: number; spendUsed: bigint; spendReset: number }, nowSec: number,
): bigint {
  if (s.spendLimit <= 0n) return 0n;
  const used = s.spendPeriod > 0 && nowSec >= s.spendReset + s.spendPeriod ? 0n : s.spendUsed;
  const left = s.spendLimit - used;
  return left > 0n ? left : 0n;
}
