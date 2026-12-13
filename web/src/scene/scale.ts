// Crisp integer scaling (docs/design-web.md §5.5): every art pixel covers a
// whole number of device pixels, so k = floor(avail × dpr / art) / dpr.

export const SCENE_W = 192;
export const SCENE_H = 128;

export interface Fit {
  /** CSS px per art px */
  readonly k: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The largest crisp scale at which an artW × artH image fits availW × availH
 * CSS px at this devicePixelRatio. Never below one device pixel per art
 * pixel, so a tiny container still shows the art (it may overflow).
 */
export function crispFit(availW: number, availH: number, dpr: number, artW = SCENE_W, artH = SCENE_H): Fit {
  const d = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  const byW = Math.floor((Math.max(0, availW) * d) / artW);
  const byH = Number.isFinite(availH) ? Math.floor((Math.max(0, availH) * d) / artH) : byW;
  const devPx = Math.max(1, Math.min(byW, byH));
  const k = devPx / d;
  return { k, width: artW * k, height: artH * k };
}
