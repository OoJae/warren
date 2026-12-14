// How the dig moves with the page (docs/brand.md, "Motion"): pure functions
// of where each room's place is on screen. The page scrolls natively; only
// the turn of each room is eased, never its position, so a room never lags
// the words beside it.

export type Pose = { readonly fold: number; readonly yaw: number; readonly pitch: number };

export const FLAT: Pose = { fold: 0, yaw: 0, pitch: 0 };

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** An ease in and out (the shape of --ease-inout). */
export function ease(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** The front page's room: the chain's flat picture at the top, a room you could stand in once the page has moved 70% of a screen. */
export function heroPose(scrollY: number, vh: number): Pose {
  const t = ease(scrollY / (0.7 * Math.max(1, vh)));
  return t === 0 ? FLAT : { fold: t, yaw: -0.5 * t, pitch: 0.5 * t };
}

/**
 * A room further down. u is how far its place's centre is below the
 * screen's centre, in screen heights (+0.5 at the bottom edge, -0.5 at the
 * top). It arrives as a flat picture, unfolds as it rises to the middle, and
 * keeps turning a little as it goes. side is +1 for a room on the right of
 * the page, -1 on the left: each turns to face the words beside it.
 */
export function roomPose(u: number, side: number): Pose {
  return {
    fold: ease((0.6 - u) / 0.5),
    yaw: side * (0.45 + 0.4 * u),
    pitch: 0.46 - 0.16 * u,
  };
}

/**
 * approach moves `cur` toward `to` as a spring would settle at 60 frames a
 * second, `rate` of the way each frame, for a frame of dt ms.
 */
export function approach(cur: Pose, to: Pose, dt: number, rate = 0.14): Pose {
  const k = 1 - (1 - rate) ** (Math.min(dt, 100) / (1000 / 60));
  const m = (a: number, b: number): number => (Math.abs(b - a) < 1e-4 ? b : a + (b - a) * k);
  return { fold: m(cur.fold, to.fold), yaw: m(cur.yaw, to.yaw), pitch: m(cur.pitch, to.pitch) };
}

export function same(a: Pose, b: Pose): boolean {
  return a.fold === b.fold && a.yaw === b.yaw && a.pitch === b.pitch;
}
