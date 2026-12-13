// The terminal's state (docs/design-web.md §3.11): a ring of 500 lines and
// a history of 100 commands kept per tab in sessionStorage. No secrets.

import { create } from "zustand";
import type { Line, LineInit } from "./types.ts";

export const MAX_LINES = 500;
export const MAX_HISTORY = 100;
const HISTORY_KEY = "warren.history";

function loadHistory(): string[] {
  try {
    const raw = typeof window === "undefined" ? null : window.sessionStorage.getItem(HISTORY_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === "string").slice(-MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function saveHistory(h: readonly string[]): void {
  try {
    window.sessionStorage.setItem(HISTORY_KEY, JSON.stringify(h));
  } catch {
    // private mode or quota: history stays in memory
  }
}

export interface TerminalState {
  readonly lines: readonly Line[];
  readonly history: readonly string[];
  /** a one-off line to focus (e.g. after Ctrl+L) */
  readonly nextId: number;
  readonly append: (lines: readonly LineInit[]) => number[];
  readonly update: (id: number, patch: Partial<Omit<Line, "id">>) => void;
  readonly settle: () => void;
  readonly clear: () => void;
  readonly remember: (command: string) => void;
}

export const useTerminal = create<TerminalState>()((set, get) => ({
  lines: [],
  history: loadHistory(),
  nextId: 1,
  append(inits) {
    const start = get().nextId;
    const made: Line[] = inits.map((l, i) => ({ ...l, id: start + i }));
    set((s) => ({ lines: [...s.lines, ...made].slice(-MAX_LINES), nextId: start + made.length }));
    return made.map((l) => l.id);
  },
  update(id, patch) {
    set((s) => ({ lines: s.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  },
  settle() {
    if (get().lines.some((l) => l.fresh)) set((s) => ({ lines: s.lines.map((l) => (l.fresh ? { ...l, fresh: false } : l)) }));
  },
  clear() {
    set({ lines: [] });
  },
  remember(command) {
    const c = command.trim();
    if (c === "") return;
    const h = get().history;
    const next = (h[h.length - 1] === c ? h : [...h, c]).slice(-MAX_HISTORY);
    saveHistory(next);
    set({ history: next });
  },
}));
