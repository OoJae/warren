// A hint, kept in localStorage, that this browser holds a burner for this
// chain (and the name of its player once known), so that a returning player
// sees "Continue as <name>" after a reload instead of a newcomer's "Play"
// (docs/design-web.md §2.3). It holds no key: the key stays in the vault, and
// the play chunk stays lazy until the button is pressed. The vault is the
// truth: a hint with no key behind it is cleared when the dialog looks.

import { create } from "zustand";
import { network } from "../config/networks.ts";
import { isName } from "../world/validate.ts";

const KEY = `warren.burner.${network.chainId}`;

/** null: no burner known here; "": a burner with no player yet; else its player's name. */
function read(): string | null {
  try {
    const v = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
    if (v === null) return null;
    return isName(v) ? v : "";
  } catch {
    return null;
  }
}

export const useBurnerHint = create<{ readonly hint: string | null }>()(() => ({ hint: read() }));

/** This browser holds a burner whose player is `name` ("" for none yet). */
export function markBurner(name: string): void {
  const v = isName(name) ? name : "";
  try { window.localStorage.setItem(KEY, v); } catch { /* the hint is only a hint */ }
  useBurnerHint.setState({ hint: v });
}

/** This browser holds no burner (forgotten, or the vault has none). */
export function clearBurner(): void {
  try { window.localStorage.removeItem(KEY); } catch { /* the hint is only a hint */ }
  useBurnerHint.setState({ hint: null });
}
