// The world's history in words (docs/design-web.md §5.8): one JournalJSON
// entry as a line of the map page's "Changes to the world".

import { clean, cleanName, cleanTitle } from "../text/sanitize.ts";
import type { JournalEntry, RoomSummary } from "../world/types.ts";

/**
 * How each room is named: its title when it is listed (or the spawn), else
 * its slug, by package path. The Threshold's path is the world's own
 * (…/world/v1), so a path's last segment is no name for it.
 */
export function roomNames(rooms: readonly RoomSummary[], spawnPath: string | null): ReadonlyMap<string, string> {
  const m = new Map<string, string>();
  for (const r of rooms) m.set(r.path, r.listed || r.path === spawnPath ? cleanTitle(r.title) : cleanName(r.slug));
  return m;
}

export function describeEntry(e: JournalEntry, names: ReadonlyMap<string, string> = new Map()): string {
  const a = e.attrs;
  // a realm's last segment that is not a version ("stewards")
  const slug = (p: string | undefined): string => cleanName((p ?? "").split("/").filter((s) => !/^v\d+$/.test(s)).pop() ?? "");
  // a room the directory does not know (yet): its namespace and name, so that
  // someone's r/someone/commons/v1 never reads as the Commons
  const path = (p: string | undefined): string =>
    (p ?? "").replace(/^gno\.land\/r\//, "").split("/").filter((s) => !/^v\d+$/.test(s)).map(cleanName).join("/");
  const room = (p: string | undefined): string => names.get(p ?? "") ?? path(p);
  // a successor is another world, whose name is its whole path (world/v2)
  const world = (p: string | undefined): string => clean((p ?? "").replace(/^gno\.land\/r\//, ""), 64);
  switch (e.type) {
    case "Register": return `${room(a["room"])} was registered${a["listed"] === "false" ? " (awaiting review)" : ""}`;
    case "Dig": return `a way was dug ${cleanName(a["dir"] ?? "")} from ${room(a["from"])} to ${room(a["to"])}`;
    case "Undig": return `the way ${cleanName(a["dir"] ?? "")} from ${room(a["from"])} was filled in`;
    case "Listed": return `${room(a["room"])} was ${a["listed"] === "true" ? "listed" : "unlisted"}`;
    case "Transfer": return `${room(a["room"])} changed hands`;
    case "Spawn": return `the spawn moved to ${room(a["room"])}`;
    case "PolicyOffer": return a["policy"] ? `governance was offered to ${slug(a["policy"])}` : "the offer of governance was withdrawn";
    case "Policy": return a["policy"] ? `${slug(a["policy"])} took over governance` : "a policy realm took over governance";
    case "SuccessorOffer": return a["successor"] ? `the world offered its place to ${world(a["successor"])}` : "the offer of a successor was withdrawn";
    case "Successor": return `${world(a["successor"])} became the world's successor`;
    default: return cleanName(e.type);
  }
}
