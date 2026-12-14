// Pacing and caps, kept apart from the chain's own limits: the session's
// spend limit and expiry are the hard bound (enforced on chain); these keep
// the resident well inside it, keep it from crowding a room, and keep it
// able to answer someone at any hour of the day.
//
// Each UTC day's caps (commands, GNOT, and calls to a language model) are
// split in two pools:
//
//   reply  a share (replyReserve) kept for greetings and answers to people;
//          by any time of the day replies may have used at most
//          share x cap x (lead + (1 - lead) x part of the day gone), with
//          the lead as a part of the day: a burst of visitors is answered
//          at once, a flood cannot use the day up, and the line keeps
//          rising until midnight, so there is something for every hour;
//   own    the rest, for the resident's own initiative (a first look,
//          lighting a lamp, walking on); by any time of the day it may have
//          used at most share x cap x (part of the day gone): an even spend.
//
// The two shares add up to the day's caps, so the day's total never goes
// over them, and what the resident does on its own never eats into what is
// kept for people. Model calls are counted and paced only for a model
// brain: the scripted brain costs nothing to ask.

import type { RunLimits } from "./config.ts";
import type { Counters } from "./store.ts";

export const DAY_MS = 86_400_000;

export type Pool = "reply" | "own";

/** UTC day of a time in ms: yyyy-mm-dd. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function dayStart(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** ms until the next UTC midnight. */
export function msUntilNextDay(ms: number): number {
  return dayStart(ms) + DAY_MS - ms;
}

/** The part of the UTC day gone by at `ms`, 0 to 1. */
export function dayShare(ms: number): number {
  return Math.min(1, Math.max(0, (ms - dayStart(ms)) / DAY_MS));
}

export const zeroCounters = (day: string): Counters => ({ day, actions: 0, spentUgnot: "0", replyActions: 0, replySpentUgnot: "0", calls: 0, replyCalls: 0 });

/** Today's counters: yesterday's are dropped at UTC midnight. */
export function today(c: Counters | null, ms: number): Counters {
  const day = dayOf(ms);
  return c?.day === day ? c : zeroCounters(day);
}

/** Count one transaction that landed (or failed in a block: its fee was paid), against its pool. */
export function counted(c: Counters, spentUgnot: bigint, pool: Pool = "own"): Counters {
  const reply = pool === "reply";
  return {
    ...c,
    actions: c.actions + 1,
    spentUgnot: (BigInt(c.spentUgnot) + spentUgnot).toString(),
    replyActions: c.replyActions + (reply ? 1 : 0),
    replySpentUgnot: (BigInt(c.replySpentUgnot) + (reply ? spentUgnot : 0n)).toString(),
  };
}

/** Count one call to a language model, against its pool. */
export function calledModel(c: Counters, pool: Pool): Counters {
  return { ...c, calls: c.calls + 1, replyCalls: c.replyCalls + (pool === "reply" ? 1 : 0) };
}

export interface Amount {
  readonly actions: number;
  readonly spendUgnot: bigint;
  /** Calls to a language model. */
  readonly calls: number;
}

function share(l: RunLimits, pool: Pool): number {
  return pool === "reply" ? l.replyReserve : 1 - l.replyReserve;
}

/** The reply line's head start, as a part of the day. */
function leadOf(l: RunLimits, pool: Pool): number {
  return pool === "reply" ? Math.min(1, l.replyLeadSec / 86_400) : 0;
}

/** How far along its day's line a pool is at day share f: 0 to 1, reaching 1 at midnight. */
function reach(l: RunLimits, pool: Pool, f: number): number {
  const lead = leadOf(l, pool);
  return lead + (1 - lead) * f;
}

/** What a pool may have used, in all, by `ms` today. */
export function allowance(l: RunLimits, pool: Pool, ms: number): Amount {
  const k = share(l, pool) * reach(l, pool, dayShare(ms));
  return {
    actions: Math.floor(k * l.dailyActions + 1e-9),
    spendUgnot: BigInt(Math.floor(k * Number(l.dailySpendUgnot))),
    calls: Math.floor(k * l.dailyModelCalls + 1e-9),
  };
}

/** What a pool has used today. */
export function used(c: Counters, pool: Pool): Amount {
  if (pool === "reply") return { actions: c.replyActions, spendUgnot: BigInt(c.replySpentUgnot), calls: c.replyCalls };
  return { actions: c.actions - c.replyActions, spendUgnot: BigInt(c.spentUgnot) - BigInt(c.replySpentUgnot), calls: c.calls - c.replyCalls };
}

/** What a pool may still use now (never negative). */
export function poolLeft(c: Counters, l: RunLimits, pool: Pool, ms: number): Amount {
  const a = allowance(l, pool, ms);
  const u = used(c, pool);
  const spend = a.spendUgnot - u.spendUgnot;
  return { actions: Math.max(0, a.actions - u.actions), spendUgnot: spend > 0n ? spend : 0n, calls: Math.max(0, a.calls - u.calls) };
}

/**
 * ms from `ms` until a pool can pay for one more command of `needUgnot`
 * (and, with `needCall`, one more model call to decide it): 0 if it can now;
 * the time to the next UTC midnight if not today.
 */
export function paceWaitMs(c: Counters, l: RunLimits, pool: Pool, ms: number, needUgnot: bigint, needCall = false): number {
  const s = share(l, pool);
  const u = used(c, pool);
  if (s <= 0 || l.dailyActions <= 0 || l.dailySpendUgnot <= 0n || (needCall && l.dailyModelCalls <= 0)) return msUntilNextDay(ms);
  // The reach of the day's line at which an action, the spend and (if needed) a model call are all free.
  const want = Math.max(
    (u.actions + 1) / (s * l.dailyActions),
    Number(u.spendUgnot + needUgnot) / (s * Number(l.dailySpendUgnot)),
    needCall ? (u.calls + 1) / (s * l.dailyModelCalls) : 0,
  );
  if (want > 1 + 1e-12) return msUntilNextDay(ms);
  const lead = leadOf(l, pool);
  const f = lead >= 1 ? 0 : (want - lead) / (1 - lead);
  const at = dayStart(ms) + Math.ceil(Math.max(0, f) * DAY_MS);
  return Math.max(0, at - ms);
}

/** The pause before the next action: uniform in [min, max] seconds. */
export function nextDelayMs(l: RunLimits, rng: () => number): number {
  const span = Math.max(0, l.maxIntervalSec - l.minIntervalSec);
  return Math.round((l.minIntervalSec + rng() * span) * 1000);
}
