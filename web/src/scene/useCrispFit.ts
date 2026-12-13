// Size the scene to the space it has: the largest crisp scale that fits the
// column's width and the height left after the fixed chrome and a usable
// terminal (reserveH), or the width alone (reserveH null: the page scrolls).

import { type RefObject, useEffect, useState } from "react";
import { type Fit, crispFit } from "./scale.ts";

/**
 * The height the scene may take in a window `windowH` tall (A1): what the
 * chrome and a usable terminal leave, but never under 45% of the window (a
 * short laptop or a phone on its side would get a 1× scene; the page scrolls
 * instead) and never over half of it (a tall screen would starve the
 * terminal to a few lines).
 */
export function sceneHeight(windowH: number, reserveH: number, artH: number): number {
  return Math.max(Math.min(Math.max(windowH - reserveH, Math.floor(windowH * 0.45)), Math.floor(windowH * 0.5)), artH);
}

export function useCrispFit(ref: RefObject<HTMLElement | null>, reserveH: number | null, maxK = 6, artW = 192, artH = 128): Fit {
  const [fit, setFit] = useState<Fit>(() => crispFit(artW * 3, artH * 3, 1, artW, artH));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (): void => {
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth - 16; // the frame around the art
      const h = reserveH === null ? Infinity : sceneHeight(window.innerHeight, reserveH, artH);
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
