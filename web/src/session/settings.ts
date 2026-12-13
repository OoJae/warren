// Reader settings (docs/design-web.md §3.11), kept in localStorage.

import { create } from "zustand";

export interface Settings {
  readonly typewriter: boolean;
  /** Departure Mono in the terminal; false = the system monospace */
  readonly pixelFont: boolean;
  /** "system" follows prefers-reduced-motion */
  readonly motion: "system" | "reduce" | "full";
  readonly receipts: boolean;
}

const KEY = "warren.settings";
const DEFAULTS: Settings = { typewriter: true, pixelFont: true, motion: "system", receipts: true };

function load(): Settings {
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (typeof v !== "object" || v === null) return DEFAULTS;
    const o = v as Record<string, unknown>;
    return {
      typewriter: typeof o["typewriter"] === "boolean" ? o["typewriter"] : DEFAULTS.typewriter,
      pixelFont: typeof o["pixelFont"] === "boolean" ? o["pixelFont"] : DEFAULTS.pixelFont,
      motion: o["motion"] === "reduce" || o["motion"] === "full" ? o["motion"] : "system",
      receipts: typeof o["receipts"] === "boolean" ? o["receipts"] : DEFAULTS.receipts,
    };
  } catch {
    return DEFAULTS;
  }
}

export interface SettingsState extends Settings {
  readonly set: (patch: Partial<Settings>) => void;
}

export const useSettings = create<SettingsState>()((set, get) => ({
  ...load(),
  set(patch) {
    set(patch);
    const { typewriter, pixelFont, motion, receipts } = get();
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ typewriter, pixelFont, motion, receipts }));
    } catch {
      // storage unavailable: settings last for this page
    }
  },
}));

function systemReduce(): boolean {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Reduced motion, from the setting or the system. */
export function useReducedMotion(): boolean {
  const motion = useSettings((s) => s.motion);
  return motion === "reduce" || (motion === "system" && systemReduce());
}
