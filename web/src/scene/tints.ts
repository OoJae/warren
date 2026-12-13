// The avatar colours the scene renderer gives people (scene.ts `people`, and
// gno/p/nym-warren001/scene/v1 `people`): a tint is a pure function of the
// name, TINTS[(fnv1a32(name) >>> 16) % 12], whoever else is in the room. Two
// people can share a tint; their name labels tell them apart. Repeated here
// because scene.ts keeps its table inside `people`; scene.test.ts checks them
// against svg().

import { MaxPeople, fnv1a32 } from "./scene.ts";

export const TINTS = [
  "#e0603a", "#5f9a4e", "#f2b84b", "#b07ad8", "#7fb8d8", "#e88aa8",
  "#d9c9a8", "#4fc0a8", "#a6d64e", "#4f86e0", "#d45fb4", "#f2efe6",
] as const;

/** A person's tint, the same in every room, whether or not the scene draws them. */
export function tintOf(name: string): string {
  return TINTS[(fnv1a32(name) >>> 16) % TINTS.length] ?? TINTS[0];
}

/** name → tint for the people a scene draws (the first MaxPeople RoomJSON lists). */
export function tintsFor(names: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of names.slice(0, MaxPeople)) out.set(name, tintOf(name));
  return out;
}
