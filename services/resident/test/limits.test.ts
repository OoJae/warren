import { describe, expect, it } from "vitest";

import { DEFAULT_EXPIRES, DEFAULT_LIMITS, checkLimits, durationSec, limitsFromEnv, type RunLimits } from "../src/config.ts";
import { allowance, calledModel, counted, dayOf, dayShare, msUntilNextDay, nextDelayMs, paceWaitMs, poolLeft, today, zeroCounters } from "../src/limits.ts";
import { countersOf } from "../src/store.ts";

const T = Date.parse("2026-12-13T23:59:30.000Z");
const MIDNIGHT = Date.parse("2026-12-14T00:00:00.000Z");
const H = 3_600_000;

describe("daily counters", () => {
  it("roll over at midnight UTC", () => {
    expect(dayOf(T)).toBe("2026-12-13");
    expect(msUntilNextDay(T)).toBe(30_000);
    const c = { ...zeroCounters("2026-12-13"), actions: 7, spentUgnot: "70000" };
    expect(today(c, T)).toBe(c);
    expect(today(c, T + 30_000)).toEqual(zeroCounters("2026-12-14"));
    expect(today(null, T)).toEqual(zeroCounters("2026-12-13"));
  });

  it("count every transaction that landed, with what it cost, against its pool", () => {
    const c = counted(counted(zeroCounters("d"), 7_852n, "reply"), 3_000n);
    expect(c).toEqual({ day: "d", actions: 2, spentUgnot: "10852", replyActions: 1, replySpentUgnot: "7852", calls: 0, replyCalls: 0 });
    expect(calledModel(calledModel(c, "reply"), "own")).toMatchObject({ actions: 2, calls: 2, replyCalls: 1 });
  });

  it("read counters saved before the reply pool as all the resident's own", () => {
    expect(countersOf({ day: "d", actions: 3, spentUgnot: "30000" })).toEqual({ day: "d", actions: 3, spentUgnot: "30000", replyActions: 0, replySpentUgnot: "0", calls: 0, replyCalls: 0 });
    expect(countersOf({ day: "d", actions: 3, spentUgnot: "30000", calls: 9, replyCalls: 4 })).toMatchObject({ calls: 9, replyCalls: 4 });
    expect(countersOf({ day: "d", actions: 3, spentUgnot: "30000", calls: 2, replyCalls: 4 })).toMatchObject({ calls: 2, replyCalls: 0 });
    expect(countersOf({ day: "d", actions: 3, spentUgnot: "30000", replyActions: 9, replySpentUgnot: "1" })).toMatchObject({ replyActions: 0 });
    expect(countersOf({ day: "d", actions: -1, spentUgnot: "0" })).toBeNull();
    expect(countersOf(null)).toBeNull();
  });
});

describe("pacing across the day", () => {
  // The defaults pinned: 120 commands and 1.5 GNOT a day, all kept for replies, 3 h lead.
  const pinned: RunLimits = { ...DEFAULT_LIMITS, replyReserve: 1 };
  const roaming: RunLimits = DEFAULT_LIMITS; // half kept for replies

  it("lets replies start a few hours ahead, then rise evenly until midnight, never past the day's cap", () => {
    expect(allowance(pinned, "reply", MIDNIGHT)).toEqual({ actions: 15, spendUgnot: 187_500n, calls: 45 }); // 3 h of 24 at once
    expect(allowance(pinned, "reply", MIDNIGHT + 12 * H)).toEqual({ actions: 67, spendUgnot: 843_750n, calls: 202 }); // 1/8 + 7/8 x 1/2
    expect(allowance(pinned, "reply", MIDNIGHT + 21 * H)).toEqual({ actions: 106, spendUgnot: 1_335_937n, calls: 320 });
    expect(allowance(pinned, "reply", MIDNIGHT + 23 * H)).toEqual({ actions: 115, spendUgnot: 1_445_312n, calls: 346 }); // still rising in the last hour
    expect(allowance(pinned, "reply", MIDNIGHT + 24 * H - 1)).toMatchObject({ actions: 119 });
  });

  it("spends the resident's own share evenly, and never touches what is kept for replies", () => {
    expect(allowance(roaming, "own", MIDNIGHT)).toEqual({ actions: 0, spendUgnot: 0n, calls: 0 });
    expect(allowance(roaming, "own", MIDNIGHT + 12 * H)).toEqual({ actions: 30, spendUgnot: 375_000n, calls: 90 });
    expect(allowance(roaming, "reply", MIDNIGHT + 12 * H)).toEqual({ actions: 33, spendUgnot: 421_875n, calls: 101 });
    // Own initiative used up its line: replies still have all of theirs.
    let c = zeroCounters("2026-12-14");
    for (let i = 0; i < 30; i++) c = counted(c, 12_500n, "own");
    expect(poolLeft(c, roaming, "own", MIDNIGHT + 12 * H)).toMatchObject({ actions: 0, spendUgnot: 0n });
    expect(poolLeft(c, roaming, "reply", MIDNIGHT + 12 * H)).toMatchObject({ actions: 33, spendUgnot: 421_875n });
    expect(allowance(pinned, "own", MIDNIGHT + 12 * H)).toEqual({ actions: 0, spendUgnot: 0n, calls: 0 }); // pinned: nothing of its own
  });

  it("the two shares never add up to more than the day's caps, at any minute", () => {
    for (const l of [pinned, roaming, { ...DEFAULT_LIMITS, replyReserve: 0.3, replyLeadSec: 86_400 }]) {
      for (let m = 0; m < 24 * 60; m += 7) {
        const at = MIDNIGHT + m * 60_000;
        const r = allowance(l, "reply", at);
        const o = allowance(l, "own", at);
        expect(r.actions + o.actions).toBeLessThanOrEqual(l.dailyActions);
        expect(r.spendUgnot + o.spendUgnot).toBeLessThanOrEqual(l.dailySpendUgnot);
        expect(r.calls + o.calls).toBeLessThanOrEqual(l.dailyModelCalls);
      }
    }
  });

  it("after a burst that uses the lead, a reply waits for the line, not for midnight", () => {
    // 01:00 UTC: ten answers at 0.025 GNOT used more than the line's 0.242 GNOT.
    let c = zeroCounters("2026-12-14");
    for (let i = 0; i < 10; i++) c = counted(c, 25_000n, "reply");
    const at = MIDNIGHT + H;
    expect(allowance(pinned, "reply", at).spendUgnot).toBe(242_187n);
    expect(poolLeft(c, pinned, "reply", at).spendUgnot).toBe(0n);
    const wait = paceWaitMs(c, pinned, "reply", at, 35_000n);
    // The line reaches 0.285 GNOT (19% of the day: 1/8 + 7/8 x f) at f = 0.0743, 01:46:58 UTC.
    expect(wait).toBe(Math.ceil(((250_000 + 35_000) / 1_500_000 - 0.125) / 0.875 * 86_400_000) - H);
    expect(wait).toBeGreaterThan(40 * 60_000);
    expect(wait).toBeLessThan(50 * 60_000);
    expect(paceWaitMs(zeroCounters("2026-12-14"), pinned, "reply", at, 35_000n)).toBe(0);
    // Waiting that long is enough.
    expect(poolLeft(c, pinned, "reply", at + wait).spendUgnot).toBeGreaterThanOrEqual(35_000n);
  });

  it("waits until midnight when today has nothing left, or nothing is kept for that pool", () => {
    let c = zeroCounters("2026-12-14");
    for (let i = 0; i < 120; i++) c = counted(c, 1_000n, "reply");
    expect(paceWaitMs(c, pinned, "reply", MIDNIGHT + 20 * H, 1_000n)).toBe(4 * H);
    expect(paceWaitMs(zeroCounters("2026-12-14"), pinned, "own", MIDNIGHT + 20 * H, 1_000n)).toBe(4 * H);
  });

  it("a resident pinned at the defaults can answer at every hour of the day, even after a flood at midnight", () => {
    // Someone asks every 30 s from midnight; each answer costs 0.03 GNOT. Every hour it still answers.
    let c = zeroCounters("2026-12-14");
    const answeredInHour = new Array<number>(24).fill(0);
    for (let at = MIDNIGHT; at < MIDNIGHT + 24 * H; at += 30_000) {
      const left = poolLeft(c, pinned, "reply", at);
      if (left.actions >= 1 && left.spendUgnot >= 30_000n) {
        c = counted(c, 30_000n, "reply");
        const hour = Math.floor((at - MIDNIGHT) / H);
        answeredInHour[hour] = (answeredInHour[hour] ?? 0) + 1;
      }
    }
    for (const n of answeredInHour) expect(n).toBeGreaterThan(0);
    expect(BigInt(c.spentUgnot)).toBeLessThanOrEqual(pinned.dailySpendUgnot);
    expect(c.actions).toBeLessThanOrEqual(pinned.dailyActions);
  });

  it("paces model calls on the same line: a flood of calls waits for the line, not for midnight", () => {
    // 01:00 UTC, pinned: the line allows 60 calls (45 at once, then 15 an hour). 60 were made.
    let c = zeroCounters("2026-12-14");
    for (let i = 0; i < 60; i++) c = calledModel(c, "reply");
    const at = MIDNIGHT + H;
    expect(allowance(pinned, "reply", at).calls).toBe(58);
    expect(poolLeft(c, pinned, "reply", at).calls).toBe(0);
    // No command was sent, so only the calls hold it back; without a model (needCall false) it could act now.
    expect(paceWaitMs(c, pinned, "reply", at, 35_000n)).toBe(0);
    const wait = paceWaitMs(c, pinned, "reply", at, 35_000n, true);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThan(15 * 60_000);
    expect(poolLeft(c, pinned, "reply", at + wait).calls).toBeGreaterThanOrEqual(1);
    // No model calls allowed at all: wait for the next day.
    expect(paceWaitMs(zeroCounters("2026-12-14"), { ...pinned, dailyModelCalls: 0 }, "reply", at, 35_000n, true)).toBe(23 * H);
  });

  it("dayShare is the part of the UTC day gone by", () => {
    expect(dayShare(MIDNIGHT)).toBe(0);
    expect(dayShare(MIDNIGHT + 6 * H)).toBe(0.25);
  });
});

describe("pacing between commands", () => {
  it("waits a uniform pick in [min, max] seconds between actions (default 30 to 60)", () => {
    expect(DEFAULT_LIMITS.minIntervalSec).toBe(30);
    expect(DEFAULT_LIMITS.maxIntervalSec).toBe(60);
    expect(nextDelayMs(DEFAULT_LIMITS, () => 0)).toBe(30_000);
    expect(nextDelayMs(DEFAULT_LIMITS, () => 0.5)).toBe(45_000);
    expect(nextDelayMs(DEFAULT_LIMITS, () => 0.999_999)).toBe(60_000);
    expect(nextDelayMs({ ...DEFAULT_LIMITS, minIntervalSec: 5, maxIntervalSec: 5 }, Math.random)).toBe(5_000);
  });
});

describe("limits from the environment", () => {
  it("override the defaults and are checked", () => {
    const l = limitsFromEnv({ RESIDENT_MIN_INTERVAL_S: "40", RESIDENT_MAX_INTERVAL_S: "90", RESIDENT_DAILY_ACTIONS: "50", RESIDENT_DAILY_SPEND_UGNOT: "500000", RESIDENT_MAX_DEPOSIT_UGNOT: "20000" });
    expect(l).toMatchObject({ minIntervalSec: 40, maxIntervalSec: 90, dailyActions: 50, dailySpendUgnot: 500_000n, maxDepositUgnot: 20_000n, maxFeeUgnot: 50_000n });
    expect(limitsFromEnv({})).toEqual(DEFAULT_LIMITS);
    expect(limitsFromEnv({ RESIDENT_REPLY_RESERVE: "0.8", RESIDENT_REPLY_LEAD_S: "3600", RESIDENT_REPLIES_PER_PLAYER_HOUR: "2" })).toMatchObject({ replyReserve: 0.8, replyLeadSec: 3600, repliesPerPlayerHour: 2 });
    expect(limitsFromEnv({ RESIDENT_DAILY_MODEL_CALLS: "100" })).toMatchObject({ dailyModelCalls: 100 });
    expect(DEFAULT_LIMITS.dailyModelCalls).toBe(360);
    expect(() => limitsFromEnv({ RESIDENT_MIN_INTERVAL_S: "90", RESIDENT_MAX_INTERVAL_S: "30" })).toThrow(/below the minimum/u);
    expect(() => limitsFromEnv({ RESIDENT_DAILY_ACTIONS: "lots" })).toThrow(/RESIDENT_DAILY_ACTIONS/u);
    expect(() => limitsFromEnv({ RESIDENT_DAILY_SPEND_UGNOT: "-1" })).toThrow(/whole number/u);
    expect(() => limitsFromEnv({ RESIDENT_REPLY_RESERVE: "1.5" })).toThrow(/RESIDENT_REPLY_RESERVE/u);
    expect(() => checkLimits({ ...DEFAULT_LIMITS, maxDepositUgnot: 600_000n })).toThrow(/deposit cap/u);
    expect(() => checkLimits({ ...DEFAULT_LIMITS, maxFeeUgnot: 0n })).toThrow(/fee ceiling/u);
  });

  it("the session lasts seven days by default: longer than a four-day judging window", () => {
    expect(DEFAULT_EXPIRES).toBe("7d");
    expect(durationSec(DEFAULT_EXPIRES)).toBe(7 * 86_400);
    expect(durationSec(DEFAULT_EXPIRES)).toBeGreaterThan(4 * 86_400);
  });
});
