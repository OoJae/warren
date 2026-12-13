// Pacing and caps, kept apart from the chain's own limits: the session's
// spend limit and expiry are the hard bound (enforced on chain); these keep
// the resident well inside it and keep it from crowding a room.

import type { RunLimits } from "./config.ts";
import type { Counters } from "./store.ts";

/** UTC day of a time in ms: yyyy-mm-dd. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** ms until the next UTC midnight. */
export function msUntilNextDay(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - ms;
}

/** Today's counters: yesterday's are dropped at UTC midnight. */
export function today(c: Counters | null, ms: number): Counters {
  const day = dayOf(ms);
  return c?.day === day ? c : { day, actions: 0, spentUgnot: "0" };
}

/** Which daily cap stops another action now, if any. */
export function capReached(c: Counters, l: RunLimits): "actions" | "spend" | null {
  if (c.actions >= l.dailyActions) return "actions";
  if (BigInt(c.spentUgnot) >= l.dailySpendUgnot) return "spend";
  return null;
}

/** Count one transaction that landed (or failed in a block: its fee was paid). */
export function counted(c: Counters, spentUgnot: bigint): Counters {
  return { day: c.day, actions: c.actions + 1, spentUgnot: (BigInt(c.spentUgnot) + spentUgnot).toString() };
}

/** The pause before the next action: uniform in [min, max] seconds. */
export function nextDelayMs(l: RunLimits, rng: () => number): number {
  const span = Math.max(0, l.maxIntervalSec - l.minIntervalSec);
  return Math.round((l.minIntervalSec + rng() * span) * 1000);
}
