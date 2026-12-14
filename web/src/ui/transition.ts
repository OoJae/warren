// Page changes into, out of and between the brand's pages dissolve in four
// steps, as rooms do in the game (docs/brand.md, "Motion"): the View
// Transitions API around wouter's navigation. The game's own moves (room to
// room) keep their scene dissolve and are not wrapped.

import { flushSync } from "react-dom";
import { isMarketing } from "../marketing/routes.ts";
import { useSettings } from "../session/settings.ts";

type Nav = (to: string, options?: { replace?: boolean; transition?: boolean }) => void;

function reduced(): boolean {
  const m = useSettings.getState().motion;
  return m === "reduce" || (m === "system" && typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/** Whether a move from `from` to `to` (paths) dissolves. */
export function dissolves(from: string, to: string): boolean {
  const path = to.split(/[?#]/)[0] ?? to;
  return path !== from && (isMarketing(from) || isMarketing(path));
}

/** wouter's aroundNav: navigate inside a view transition where one is wanted and the browser has them. */
export function aroundNav(navigate: Nav, to: string, options?: { replace?: boolean; transition?: boolean }): void {
  if (typeof document.startViewTransition !== "function" || reduced() || !dissolves(window.location.pathname, to)) {
    navigate(to, options);
    return;
  }
  document.startViewTransition(() => {
    flushSync(() => { navigate(to, options); });
  });
}
