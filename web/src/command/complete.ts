// Tab completion (docs/design-web.md §5.6): the first word from the world's
// verbs and synonyms plus the room's own; later words from exits, things in
// reach and the names of people here.

import type { Item, Room } from "../world/types.ts";

/** The world's verbs, most used first: completion offers them in this order. */
export const FIRST_WORDS = [
  "look", "l", "go", "n", "s", "e", "w", "ne", "nw", "se", "sw", "u", "d", "in", "out",
  "say", "emote", "who", "inventory", "i", "examine", "x", "take", "get", "drop", "give", "home", "help",
  "@exits", "@source", "@whoami", "map", "play", "clear", "history",
] as const;

export interface CompletionContext {
  readonly room: Room | null;
  readonly inventory: readonly Item[];
  readonly self: string | null;
}

export interface Completion {
  /** the full input after accepting candidates[index] */
  readonly candidates: readonly string[];
  /** the input up to the word being completed */
  readonly prefix: string;
}

const uniq = (xs: readonly string[]): string[] => [...new Set(xs)];

function wordsFor(verb: string, ctx: CompletionContext, afterTo: boolean): string[] {
  const room = ctx.room;
  const exits = room?.exits.map((e) => e.dir) ?? [];
  const floor = room?.floor.map((i) => i.name.toLowerCase()) ?? [];
  const held = ctx.inventory.map((i) => i.name.toLowerCase());
  const people = (room?.here.map((p) => p.name) ?? []).filter((n) => n !== ctx.self);
  switch (verb) {
    case "go": return exits;
    case "take": case "get": return floor;
    case "drop": return held;
    case "give": return afterTo ? people : held;
    case "examine": case "x": case "look": return uniq([...held, ...floor]);
    default: return uniq([...floor, ...held, ...people]);
  }
}

/**
 * Candidates for the word under the cursor (the end of `input`). Several
 * words may be offered for multi-word item names (they complete whole).
 */
export function complete(input: string, ctx: CompletionContext): Completion {
  const m = /^(\s*)(\S*)$/.exec(input);
  if (m) {
    const word = (m.at(2) ?? "").toLowerCase();
    // this room's own verbs first (they are what it is about), then the world's in order of use, not A–Z (A15)
    const verbs = uniq([...(ctx.room?.verbs ?? []), ...FIRST_WORDS]);
    return { prefix: m.at(1) ?? "", candidates: verbs.filter((v) => v.startsWith(word) && v !== word) };
  }
  const verb = (/^\s*(\S+)/.exec(input)?.[1] ?? "").toLowerCase();
  const rest = input.slice(input.indexOf(verb) + verb.length).replace(/^\s+/, "");
  const afterTo = verb === "give" && / to\s/.test(` ${rest}`);
  const tail = afterTo ? rest.slice(rest.lastIndexOf(" to ") + 4) : rest;
  const pool = wordsFor(verb, ctx, afterTo);
  const want = tail.toLowerCase();
  const prefix = input.slice(0, input.length - tail.length);
  return { prefix, candidates: pool.filter((w) => w.startsWith(want) && w !== want).sort() };
}
