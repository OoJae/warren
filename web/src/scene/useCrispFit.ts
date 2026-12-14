// Size the scene to the space it has: the largest crisp scale that fits the
// column's width and the height left after the fixed chrome and a usable
// terminal (reserveH), or the width alone (reserveH null: the page scrolls).

import { type RefObject, useEffect, useState } from "react";
import { type Fit, crispFit } from "./scale.ts";

/**
 * The height the scene may take in a window `windowH` tall (A1): what the
 * chrome and a usable terminal leave, but never under 45% of the window or
 * 2× the art, whichever is less (a short laptop or a phone on its side would
 * get a 1× scene; the page scrolls instead), and never over half of it (a
 * tall screen would starve the terminal to a few lines). The 2× is in CSS
 * px: crispFit counts whole device pixels, so at a device scale of 1.25 it
 * needs 3 of them per art pixel (k = 2.4), not 2.5 rounded down (k = 1.6).
 */
export function sceneHeight(windowH: number, reserveH: number, artH: number, dpr = 1): number {
  const d = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  const floor = Math.min(Math.floor(windowH * 0.45), Math.ceil((Math.ceil(2 * d) * artH) / d));
  return Math.max(Math.min(Math.max(windowH - reserveH, floor), Math.floor(windowH * 0.5)), artH);
}

/**
 * Where the terminal's type is 22 px at 1.4 rather than 16.5 px at 1.45
 * (styles/tokens.css says the same): only a window that shows TERM_LINES of
 * it under a 3× scene (deskReserve's chrome 258 + 384 + 10 × 30.8 = 950 px
 * tall) and still holds the Commons' greeting at that size. Measured on
 * Onyx: 9.4 lines from 1760 px wide, so a 1080p monitor's browser window
 * (950 to 980 px tall) has it; 10.4 at 1680 and 11.4 at 1440, which need a
 * window 1000 px tall.
 */
export const BIG_TYPE = "(min-width: 1760px) and (min-height: 950px), (min-width: 1440px) and (min-height: 1000px)";

/**
 * Lines of text the terminal keeps beside the scene: a room's greeting (its
 * title, description, exits, who and what is here, the ghost's hint) is
 * eight to ten at 1280 px wide; the Commons on Onyx is ten and a half, its
 * description wrapped to five.
 */
export const TERM_LINES = 10;

/**
 * The height a desktop room page needs besides the scene, as measured at
 * 1280 × 800: the top bar 58, the page's padding 32, the frame 12, the plaque
 * 48, the stage's two gaps 20, the terminal's border, padding and prompt 52,
 * one row of doorways 36, and TERM_LINES of terminal text. It is the same in
 * every room, so the scene keeps one size as you walk: where a room's
 * doorways wrap to a second row (the Threshold below about 1500 px wide),
 * the terminal gives up those 44 px instead, about two lines.
 */
export function deskReserve(big: boolean): number {
  return 58 + 32 + 12 + 48 + 20 + 52 + 36 + Math.ceil(TERM_LINES * (big ? 22 * 1.4 : 16.5 * 1.45));
}

export function useCrispFit(ref: RefObject<HTMLElement | null>, reserveH: number | null, maxK = 6, artW = 192, artH = 128): Fit {
  const [fit, setFit] = useState<Fit>(() => crispFit(artW * 3, artH * 3, 1, artW, artH));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (): void => {
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth - 16; // the frame around the art
      const h = reserveH === null ? Infinity : sceneHeight(window.innerHeight, reserveH, artH, dpr);
      let f = crispFit(w, h, dpr, artW, artH);
      if (f.k > maxK) f = crispFit(artW * maxK, artH * maxK, dpr, artW, artH);
      setFit((old) => (old.k === f.k && old.width === f.width ? old : f));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref, reserveH, maxK, artW, artH]);
  return fit;
}
