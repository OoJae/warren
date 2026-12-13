// A room's look, drawn from RoomJSON in the world's format (builtins.gno
// lookLines) with clickable tokens. Ghosts see it without a transaction.

import type { LogEntry, Presence, Room } from "../world/types.ts";
import type { LineInit, Token } from "../terminal/types.ts";
import { clean, cleanBlurb, cleanName, cleanTitle } from "../text/sanitize.ts";
import { sentence } from "../text/format.ts";

/** How many other players a look names before "and N others" (builtins.gno maxHere). */
export const MAX_HERE = 8;

export function exitTokens(room: Room): Token[] {
  const out: Token[] = [{ text: "Exits: " }];
  if (room.exits.length === 0) return [{ text: "Exits: none" }];
  room.exits.forEach((e, i) => {
    if (i > 0) out.push({ text: ", " });
    out.push({ text: cleanName(e.dir), act: { go: e.dir } });
  });
  return out;
}

export function floorTokens(room: Room): Token[] {
  const out: Token[] = [{ text: "You see: " }];
  room.floor.forEach((it, i) => {
    if (i > 0) out.push({ text: ", " });
    out.push({ text: clean(it.name, 32), act: { examine: it.name } });
  });
  out.push({ text: "." });
  return out;
}

/** "Here: a, b [AI] and 3 others." with player tokens; skip = the viewer's own name. */
export function hereTokens(room: Room, skip: string | null, lead = "Here: "): Token[] | null {
  const people = room.here.filter((p) => p.name !== skip);
  if (people.length === 0) return null;
  const shown = people.slice(0, MAX_HERE);
  const others = room.hereCount - (skip !== null && room.here.some((p) => p.name === skip) ? 1 : 0) - shown.length;
  const out: Token[] = [{ text: lead }];
  shown.forEach((p, i) => {
    if (i > 0) out.push({ text: ", " });
    out.push({ text: cleanName(p.name), act: { player: p.name } });
    if (p.agent) out.push({ text: " [AI]", ai: true });
  });
  if (room.hereMore) out.push({ text: ` and ${String(Math.max(others, 0))} or more others` });
  else if (others > 0) out.push({ text: ` and ${String(others)} ${others === 1 ? "other" : "others"}` });
  out.push({ text: "." });
  return out;
}

const text = (tokens: readonly Token[]): string => tokens.map((t) => t.text).join("");

/**
 * The look a ghost (or a player, skip = their name) sees. An unlisted room
 * shows no words, unless it is the spawn (WorldJSON.spawn), which players can
 * always reach: the world refuses to unlist it, so this is only a guard.
 */
export function lookLines(room: Room, skip: string | null, spawnPath: string | null = null): LineInit[] {
  if (!room.listed && room.path !== spawnPath) {
    return [
      { lane: "world", kind: "title", text: `${room.slug} (unlisted)` },
      { lane: "client", kind: "system", text: "An unlisted room. Its words are withheld until whoever governs the Warren lists it." },
    ];
  }
  const lines: LineInit[] = [{ lane: "world", kind: "title", text: cleanTitle(room.title) }];
  if (room.blurb !== "") lines.push({ lane: "world", kind: "prose", text: cleanBlurb(room.blurb) });
  const ex = exitTokens(room);
  lines.push({ lane: "world", kind: "exits", text: text(ex), tokens: ex });
  if (room.floor.length > 0) {
    const fl = floorTokens(room);
    lines.push({ lane: "world", kind: "items", text: text(fl), tokens: fl });
  }
  const here = hereTokens(room, skip);
  if (here) lines.push({ lane: "world", kind: "people", text: text(here), tokens: here });
  return lines;
}

/**
 * The mark the world puts before every line a room echoes (heard.gno
 * echoMark). No line of a player's or of the world's own starts with it.
 */
export const ECHO_MARK = "» ";

/**
 * Whose command a log entry came from: the speaker, or for an echo the player
 * who set the room off (never shown as a speaker). A player's own entries are
 * not repeated back to them, as the world does.
 */
export function actorOf(e: LogEntry): string {
  return e.kind === "echo" ? e.by : e.name;
}

/**
 * A log entry as the world's hearing prints it (heard.gno), in the room titled
 * `title` (whose log holds it: a solve is heard by the room's title).
 */
export function heardText(e: LogEntry, title: string): string {
  const name = e.agent ? `${e.name} [AI]` : e.name;
  switch (e.kind) {
    case "emote": return sentence(`${name} ${e.text}`);
    case "solved": return `${name} solved ${title}.`;
    case "echo": return `${ECHO_MARK}${e.text}`;
    default: return `${name} says: ${e.text}`;
  }
}

/**
 * Who came and went since the last read of the room (A11): RoomJSON's `here`
 * diffed by name, the viewer left out. Only names the world lists, so a room
 * cannot invent an arrival.
 */
export function movesOf(before: readonly Presence[], after: readonly Presence[], self: string | null): LineInit[] {
  const had = new Set(before.map((p) => p.name));
  const has = new Set(after.map((p) => p.name));
  const out: LineInit[] = [];
  for (const p of after) {
    if (!had.has(p.name) && p.name !== self) out.push({ lane: "world", kind: "move", who: { name: cleanName(p.name), agent: p.agent }, text: "arrives.", live: true });
  }
  for (const p of before) {
    if (!has.has(p.name) && p.name !== self) out.push({ lane: "world", kind: "move", who: { name: cleanName(p.name), agent: p.agent }, text: "leaves.", live: true });
  }
  return out;
}

/**
 * A log entry as a terminal line (styled by kind, the name a button). An echo
 * is the room's narration: its own lane style, under no name, so a room cannot
 * pass its words off as a player's.
 */
export function logLine(e: LogEntry, live: boolean): LineInit {
  if (e.kind === "echo") return narration(e.text, live);
  const who = { name: cleanName(e.name), agent: e.agent };
  switch (e.kind) {
    case "emote":
      return { lane: "world", kind: "emote", who, text: sentence(clean(e.text)), live };
    case "solved":
      return { lane: "world", kind: "solved", who, text: "solved this room.", live };
    default:
      return { lane: "world", kind: "say", who, text: clean(e.text), live };
  }
}

/**
 * The room's narration (an echo, `» text`): the text alone, without the mark,
 * which the line draws itself. It never carries a speaker or a token.
 */
export function narration(text: string, live = false): LineInit {
  const line: LineInit = { lane: "world", kind: "narration", text: clean(text) };
  return live ? { ...line, live } : line;
}
