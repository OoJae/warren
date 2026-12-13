// Live log lines and their dedupe against a command's output (docs/design-web.md
// §3.9): a command's output starts with what the others said since the
// player's last command, which the live poll may already have shown.

import type { LogEntry } from "../world/types.ts";
import { heardText } from "./look.ts";

const same = (a: LogEntry, b: LogEntry): boolean => a.h === b.h && a.name === b.name && a.kind === b.kind && a.text === b.text && a.by === b.by;

/**
 * The entries of `next` that are newer than everything in `prev` (both oldest
 * first, as RoomJSON lists them). `prev === null` (first sight of the room)
 * yields nothing: the look shows the recent lines instead.
 */
export function newEntries(prev: readonly LogEntry[] | null, next: readonly LogEntry[]): LogEntry[] {
  if (prev === null) return [];
  const last = prev.at(-1);
  if (last === undefined) return [...next];
  for (let i = next.length - 1; i >= 0; i--) {
    const e = next.at(i);
    if (e !== undefined && same(e, last)) return next.slice(i + 1);
  }
  return next.filter((e) => e.h > last.h || (e.h === last.h && !prev.some((p) => same(p, e))));
}

/** Drop the leading lines of a Do output that the live log already showed. */
export function dropHeard(output: readonly string[], shown: ReadonlySet<string>): string[] {
  let i = 0;
  while (i < output.length && shown.has(output[i] ?? "")) i++;
  return output.slice(i);
}

/** The hearing text of entries of the room titled `title`, for the `shown` set. */
export function heardSet(entries: readonly LogEntry[], title: string): Set<string> {
  return new Set(entries.map((e) => heardText(e, title)));
}
