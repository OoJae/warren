import { describe, expect, it } from "vitest";
import { clientId, dayOf, normalizeIp, refusal } from "../src/limits.ts";

describe("limits", () => {
  it("counts an IPv6 client by its /64 and an IPv4-mapped one as IPv4", () => {
    expect(normalizeIp("203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeIp("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(normalizeIp("2001:DB8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(normalizeIp("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientId("s", "2001:db8:1:2::1")).toBe(clientId("s", "2001:db8:1:2:ffff::"));
    expect(clientId("s", "203.0.113.7")).not.toBe(clientId("t", "203.0.113.7"));
    expect(clientId("s", "203.0.113.7")).toMatch(/^[0-9a-f]{24}$/u);
  });

  it("refuses a banned client first, then one holding a pass, then one inside its period", () => {
    const now = 1_000_000_000;
    expect(refusal(undefined, now, 3600, false)).toBeNull();
    expect(refusal({ lastIssue: now - 10, bannedUntil: now + 5000, bannedFor: "flagged" }, now, 3600, true)?.code).toBe("banned");
    expect(refusal({ lastIssue: now - 10, bannedUntil: 0, bannedFor: "" }, now, 3600, true)?.code).toBe("has-pass");
    const r = refusal({ lastIssue: now - 1000, bannedUntil: 0, bannedFor: "" }, now, 3600, false);
    expect(r?.code).toBe("rate-limited");
    expect(r?.retryAfterSec).toBe(3599);
    expect(r?.message).toContain("1 h");
    expect(refusal({ lastIssue: now - 1000, bannedUntil: 0, bannedFor: "" }, now, 600, false)?.message).toContain("10 min");
    expect(refusal({ lastIssue: now - 3_600_001, bannedUntil: 0, bannedFor: "" }, now, 3600, false)).toBeNull();
    expect(dayOf(Date.UTC(2026, 11, 14, 23, 59))).toBe("2026-12-14");
  });
});
