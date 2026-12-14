import { describe, expect, it } from "vitest";
import { type Chamber, at, line, plan } from "../src/landing/shaft.ts";

// five chambers a screen apart, left and right by turns, as on the front page at 1440×900
const H = 900;
const CHAMBERS: Chamber[] = [0, 1, 2, 3, 4].map((k) => {
  const left = k % 2 === 0;
  return { x: left ? 30 : 1410, cx: left ? 360 : 1080, cy: k * H + H / 2 };
});
const BOUNDS = [1, 2, 3, 4].map((k) => k * H);

describe("the tunnel's shaft", () => {
  const t = plan(CHAMBERS, BOUNDS);
  if (!t) throw new Error("no plan");

  it("goes down beside each chamber and across between them, at right angles, into the last chamber", () => {
    expect(t.main[0]).toEqual([30, 0]);
    for (let i = 1; i < t.main.length; i++) {
      const [a, b] = [t.main[i - 1], t.main[i]];
      // every stretch is straight down or straight across
      expect(a?.[0] === b?.[0] || a?.[1] === b?.[1]).toBe(true);
    }
    // crossings lie on the boundaries between chambers
    for (const m of BOUNDS) expect(t.main.filter((p) => p[1] === m)).toHaveLength(2);
    // and it ends in the middle of the last room
    expect(t.main[t.main.length - 1]).toEqual([360, 4 * H + H / 2]);
    expect(t.stubs.map((s) => s.to)).toEqual(CHAMBERS.slice(0, 4).map((c) => [c.cx, c.cy]));
    expect(line([[1, 2], [3, 4]])).toBe("M1 2L3 4");
  });

  it("carries the lantern smoothly: no jump, never back up, and only down or across", () => {
    let prev = at(t, -50);
    expect(prev).toMatchObject({ x: 30, y: 0, s: 0, arrived: false });
    for (let a = -50; a <= t.end + 50; a += 0.5) {
      const p = at(t, a);
      expect(Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y)).toBeLessThan(12);
      expect(p.y).toBeGreaterThanOrEqual(prev.y);
      expect(p.s).toBeGreaterThanOrEqual(prev.s);
      prev = p;
    }
  });

  it("keeps pace with the page on the way down, and arrives only at the end", () => {
    // in the middle of a run the lantern is near the anchor
    const mid = at(t, 1350);
    expect(mid.x).toBe(1410);
    expect(Math.abs(mid.y - 1350)).toBeLessThan(140);
    expect(at(t, t.end - 1).arrived).toBe(false);
    expect(at(t, t.end)).toMatchObject({ x: 360, y: 4 * H + H / 2, s: t.total, arrived: true });
    // each side passage opens where the shaft passes it
    t.stubs.forEach((st, k) => {
      const c = CHAMBERS[k];
      expect(st.s).toBeGreaterThan(0);
      expect(st.s).toBeLessThan(t.total);
      expect(st.from).toEqual([c?.x, c?.cy]);
    });
  });

  it("gives the crossings less of the page on a short one, and refuses chambers out of order", () => {
    const short = plan(CHAMBERS.map((c, k) => ({ ...c, cy: k * 200 + 100 })), [200, 400, 600, 800]);
    expect(short).not.toBeNull();
    if (short) {
      for (let a = 0; a < short.end; a += 1) expect(Number.isFinite(at(short, a).x)).toBe(true);
    }
    expect(plan(CHAMBERS, [900, 800, 2700, 3600])).toBeNull();
    expect(plan([], [])).toBeNull();
    expect(plan(CHAMBERS, BOUNDS.slice(1))).toBeNull();
  });
});
