// The scene image's text alternative (docs/design-web.md §5.5).

import type { Room } from "../world/types.ts";
import { cleanName, cleanTitle } from "../text/sanitize.ts";
import { andList } from "../text/format.ts";

export function sceneAlt(room: Room): string {
  if (!room.listed) return "An unlisted room";
  const people = room.here.map((h) => cleanName(h.name));
  const who = people.length === 0
    ? "nobody here"
    : `${String(room.hereCount)} ${room.hereCount === 1 ? "person" : "people"} here (${people.slice(0, 8).join(", ")}${people.length > 8 ? ", …" : ""})`;
  const exits = room.exits.length === 0 ? "no exits" : `exits ${andList(room.exits.map((e) => cleanName(e.dir)))}`;
  return `Pixel-art scene of ${cleanTitle(room.title)}: ${who}; ${exits}.`;
}
