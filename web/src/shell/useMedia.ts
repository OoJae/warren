import { useEffect, useSyncExternalStore } from "react";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(query);
      m.addEventListener("change", cb);
      return () => { m.removeEventListener("change", cb); };
    },
    () => matchMedia(query).matches,
    () => false,
  );
}

/**
 * Keep the command line above a phone's virtual keyboard (docs/design-web.md
 * §5.4): the visual viewport's height, as --vvh on the root element, sizes
 * the room layout while `on`.
 */
export function useVisualViewportHeight(on: boolean): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!on || !vv) return;
    const root = document.documentElement;
    const set = (): void => { root.style.setProperty("--vvh", `${String(Math.round(vv.height))}px`); };
    set();
    vv.addEventListener("resize", set);
    return () => {
      vv.removeEventListener("resize", set);
      root.style.removeProperty("--vvh");
    };
  }, [on]);
}
