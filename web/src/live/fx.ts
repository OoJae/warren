// One-shot effects (docs/design-web.md §5.11): a sparkle around the scene on
// Solved, a 1 px shake on a refusal. Stamps, so each trigger replays.

import { create } from "zustand";

export interface Fx {
  readonly sparkle: number;
  readonly shake: number;
  readonly celebrate: () => void;
  readonly refuse: () => void;
}

export const useFx = create<Fx>()((set) => ({
  sparkle: 0,
  shake: 0,
  celebrate: () => { set({ sparkle: Date.now() }); },
  refuse: () => { set({ shake: Date.now() }); },
}));
