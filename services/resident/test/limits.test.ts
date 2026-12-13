import { describe, expect, it } from "vitest";

import { DEFAULT_LIMITS, checkLimits, limitsFromEnv } from "../src/config.ts";
import { capReached, counted, dayOf, msUntilNextDay, nextDelayMs, today } from "../src/limits.ts";

const T = Date.parse("2026-12-13T23:59:30.000Z");

describe("daily counters", () => {
  it("roll over at midnight UTC", () => {
    expect(dayOf(T)).toBe("2026-12-13");
    expect(msUntilNextDay(T)).toBe(30_000);
    const c = { day: "2026-12-13", actions: 7, spentUgnot: "70000" };
    expect(today(c, T)).toBe(c);
    expect(today(c, T + 30_000)).toEqual({ day: "2026-12-14", actions: 0, spentUgnot: "0" });
    expect(today(null, T)).toEqual({ day: "2026-12-13", actions: 0, spentUgnot: "0" });
  });

  it("count every transaction that landed, with what it cost", () => {
    const c = counted(counted({ day: "d", actions: 0, spentUgnot: "0" }, 7_852n), 0n);
    expect(c).toEqual({ day: "d", actions: 2, spentUgnot: "7852" });
  });

  it("cap actions and spend per day", () => {
    const l = { ...DEFAULT_LIMITS, dailyActions: 3, dailySpendUgnot: 20_000n };
    expect(capReached({ day: "d", actions: 2, spentUgnot: "19999" }, l)).toBeNull();
    expect(capReached({ day: "d", actions: 3, spentUgnot: "0" }, l)).toBe("actions");
    expect(capReached({ day: "d", actions: 0, spentUgnot: "20000" }, l)).toBe("spend");
    expect(capReached({ day: "d", actions: 0, spentUgnot: "0" }, { ...l, dailyActions: 0 })).toBe("actions");
  });
});

describe("pacing", () => {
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
    expect(() => limitsFromEnv({ RESIDENT_MIN_INTERVAL_S: "90", RESIDENT_MAX_INTERVAL_S: "30" })).toThrow(/below the minimum/u);
    expect(() => limitsFromEnv({ RESIDENT_DAILY_ACTIONS: "lots" })).toThrow(/RESIDENT_DAILY_ACTIONS/u);
    expect(() => limitsFromEnv({ RESIDENT_DAILY_SPEND_UGNOT: "-1" })).toThrow(/whole number/u);
    expect(() => checkLimits({ ...DEFAULT_LIMITS, maxDepositUgnot: 600_000n })).toThrow(/deposit cap/u);
    expect(() => checkLimits({ ...DEFAULT_LIMITS, maxFeeUgnot: 0n })).toThrow(/fee ceiling/u);
  });
});
