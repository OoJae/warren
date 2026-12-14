// The tunnel the front page's lantern travels (docs/brand.md, "Motion"):
// one shaft dug down the page's outer edges, crossing between chambers,
// with a side passage into each, and its last passage into the empty
// chamber. Pure geometry: where the shaft runs, and where the lantern is
// for a given point of the page.

import { ease } from "./scroll.ts";

export type Pt = readonly [number, number];

/** One chamber, in px from the dig's top left: the shaft's x beside it, and the centre of its room. */
export type Chamber = { readonly x: number; readonly cx: number; readonly cy: number };

/** A stretch of the shaft and the stretch of the page (anchor px) over which the lantern travels it. */
type Leg = { readonly a0: number; readonly a1: number; readonly p0: Pt; readonly p1: Pt; readonly s0: number; readonly len: number; readonly cross: boolean };

export type Tunnel = {
  /** the shaft, as one line through these points */
  readonly main: readonly Pt[];
  /** the side passages into every chamber but the last, and how far along the shaft each one opens */
  readonly stubs: readonly { readonly from: Pt; readonly to: Pt; readonly s: number }[];
  readonly legs: readonly Leg[];
  /** the shaft's length */
  readonly total: number;
  /** the anchor at which the lantern is in the last chamber */
  readonly end: number;
};

/**
 * plan lays the shaft: down beside each chamber, across at each boundary
 * between chambers (bounds, one fewer than the chambers), and at the last
 * chamber in through its side. Each crossing takes `cross` px of the page,
 * and walking into the last chamber `enter` px; the runs down share the rest.
 */
export function plan(chambers: readonly Chamber[], bounds: readonly number[], cross = 240, enter = 200): Tunnel | null {
  const n = chambers.length;
  if (n === 0 || bounds.length !== n - 1) return null;
  const first = chambers[0], last = chambers[n - 1];
  // the runs down must keep some length of their own: on a short page, the crossings take less
  let w = cross;
  let prev = 0;
  for (let k = 0; k < n; k++) {
    const stop = k < n - 1 ? bounds[k] : last.cy;
    const room = stop - prev;
    if (room <= 0) return null;
    w = Math.min(w, room * (k === 0 || k === n - 1 ? 1 : 0.5));
    prev = stop;
  }
  const h = w / 2;

  const main: Pt[] = [[first.x, 0]];
  const legs: Leg[] = [];
  let s = 0;
  const leg = (a0: number, a1: number, p0: Pt, p1: Pt, crossing: boolean): void => {
    const len = Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1]);
    legs.push({ a0, a1, p0, p1, s0: s, len, cross: crossing });
    s += len;
    main.push(p1);
  };
  const stubs: { from: Pt; to: Pt; s: number }[] = [];
  let a = 0, y = 0;
  for (let k = 0; k < n - 1; k++) {
    const c = chambers[k], next = chambers[k + 1], m = bounds[k];
    const runStart = s;
    leg(a, m - h, [c.x, y], [c.x, m], false);
    stubs.push({ from: [c.x, c.cy], to: [c.cx, c.cy], s: runStart + (c.cy - y) });
    leg(m - h, m + h, [c.x, m], [next.x, m], true);
    a = m + h;
    y = m;
  }
  leg(a, last.cy, [last.x, y], [last.x, last.cy], false);
  leg(last.cy, last.cy + enter, [last.x, last.cy], [last.cx, last.cy], true);
  return { main, stubs, legs, total: s, end: last.cy + enter };
}

/**
 * Where the lantern is when the page's anchor (a line across the screen) is
 * `a` px below the dig's top: on a run down it keeps pace with the page, on
 * a crossing it walks across while the page moves `cross` px. `s` is how far
 * along the shaft it is; `arrived`, whether it has walked into the last chamber.
 */
export function at(t: Tunnel, a: number): { x: number; y: number; s: number; arrived: boolean } {
  if (t.legs.length === 0) return { x: 0, y: 0, s: 0, arrived: false };
  const first = t.legs[0], last = t.legs[t.legs.length - 1];
  if (a <= first.a0) return { x: first.p0[0], y: first.p0[1], s: 0, arrived: false };
  if (a >= t.end) return { x: last.p1[0], y: last.p1[1], s: t.total, arrived: true };
  for (const l of t.legs) {
    if (a >= l.a1) continue;
    const u = l.a1 > l.a0 ? (a - l.a0) / (l.a1 - l.a0) : 1;
    const f = l.cross ? ease(u) : u;
    return { x: l.p0[0] + (l.p1[0] - l.p0[0]) * f, y: l.p0[1] + (l.p1[1] - l.p0[1]) * f, s: l.s0 + l.len * f, arrived: false };
  }
  return { x: last.p1[0], y: last.p1[1], s: t.total, arrived: true };
}

/** An SVG path through these points, as one line. */
export function line(pts: readonly Pt[]): string {
  return pts.map((p, i) => `${i === 0 ? "M" : "L"}${String(p[0])} ${String(p[1])}`).join("");
}
