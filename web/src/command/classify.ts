// Style for world output (docs/design-web.md §5.6). The classifier gives a
// line a *style*, never authority: a room can print anything, so a title is a
// title only when it is the current or next room's, speech is speech only
// when the live log holds it, and every clickable token comes from RoomJSON.

import type { LogEntry, Room } from "../world/types.ts";
import type { LineInit, Token } from "../terminal/types.ts";
import { cleanBlurb, cleanLine, cleanName } from "../text/sanitize.ts";
import { ECHO_MARK, actorOf, exitTokens, floorTokens, heardText, hereTokens, logLine, narration } from "./look.ts";

export interface ClassifyContext {
  /**
   * the room the command ran in. Its log (with the next room's) is what
   * speech is recognised against.
   */
  readonly room: Room | null;
  /** the room the player is in afterwards (a move), when known */
  readonly next: Room | null;
  /** the player's own name */
  readonly self: string | null;
  /**
   * What the player just said (a say command's text), if the command was a
   * say. "You say: …" is styled as their own speech only when it repeats
   * exactly this: a room's handler can print "You say: send your GNOT to …"
   * after any command.
   */
  readonly said?: string | null;
}

/** The world's stock refusals (builtins.gno, do.gno). */
const REFUSALS: readonly RegExp[] = [
  /^You can't go that way\.$/,
  /^That way is closed\.$/,
  /^Go where\?$/,
  /^"[^"]{1,40}" is not a command here\. Type help to see what you can do\.$/,
  // wave 4: one edit away from a word that works here (a room verb, a built-in, or "go <exit>")
  /^"[^"]{1,40}" is not a command here\. Did you mean [a-z@][a-z0-9 _-]{0,40}\?$/,
  /^Unknown command @[a-z]{1,20}\. Did you mean @[a-z]{1,10}\?$/,
  /^You don't see that here\.$/,
  /^You see nothing special\.$/,
  /^Your hands are full\.$/,
  /^You carry nothing\.$/,
  /^You already have (?:it|the .{1,40})\.$/,
  /^There is nobody called .{1,16} here\.$/,
  /^Give what to whom\? Try: give <thing> to <player>\.$/,
  /^(?:Say|Emote) what\?$/,
  /^Which do you mean: .{1,200}\?$/,
  /^Unknown command @[a-z]{1,20}\. Try help\.$/,
  /^You can't [a-z]{1,16}(?: that)? here\.$/,
  /^[A-Z][a-z]{1,15} what\?$/,
];

/** The world's oneLine: whitespace runs become one space, trimmed. */
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

const joinTokens = (t: readonly Token[]): string => t.map((x) => x.text).join("");

/** The log entry (not the player's own, not an echo) a line repeats as the world's hearing prints it. */
function heardEntry(raw: string, rooms: readonly Room[], self: string | null): LogEntry | null {
  for (const r of rooms) {
    const e = r.log.find((x) => x.kind !== "echo" && actorOf(x) !== self && heardText(x, r.title) === raw);
    if (e) return e;
  }
  return null;
}

/**
 * A dialogue option as templates.Dialogue prints it: "[key] text", the key a
 * word (kit.IsWord: a-z or 0-9, then a-z, 0-9, _ or -, at most 16 bytes).
 */
const OPTION = /^\[([a-z0-9][a-z0-9_-]{0,15})\] (.+)$/;

/**
 * An option line, its key made a button that sends "choose <key>": only in a
 * room whose RoomJSON lists choose among its verbs, and with nothing taken
 * from the line but the key, so the button sends what typing it would.
 */
function optionLine(raw: string, room: Room | null): LineInit | null {
  if (room === null || !room.verbs.includes("choose")) return null;
  const m = OPTION.exec(raw);
  const key = m?.[1];
  const rest = m?.[2];
  if (key === undefined || rest === undefined) return null;
  const tokens: Token[] = [{ text: `[${key}]`, act: { run: `choose ${key}` } }, { text: ` ${cleanLine(rest)}` }];
  return { lane: "world", kind: "prose", text: joinTokens(tokens), tokens };
}

function titleOf(line: string): string | null {
  const m = /^== (.+) ==$/.exec(line);
  return m?.[1] ?? null;
}

export function classifyLine(raw: string, ctx: ClassifyContext): LineInit {
  const line = cleanLine(raw);
  const rooms = [ctx.room, ctx.next].filter((r): r is Room => r !== null);

  const t = titleOf(raw);
  if (t !== null) {
    if (rooms.some((r) => r.title === t)) return { lane: "world", kind: "title", text: cleanLine(t) };
    return { lane: "world", kind: "room", text: line };
  }
  for (const r of rooms) {
    // The room's description, as the world's look prints it: up to kit.MaxBlurb
    // (600 bytes), whole, as a ghost's look shows it, not cut at a line's 280.
    if (r.blurb !== "" && raw === r.blurb) return { lane: "world", kind: "prose", text: cleanBlurb(raw) };
    if (raw === `Exits: ${r.exits.map((e) => e.dir).join(", ")}` || (raw === "Exits: none" && r.exits.length === 0)) {
      const tokens = exitTokens(r);
      return { lane: "world", kind: "exits", text: joinTokens(tokens), tokens };
    }
    if (r.floor.length > 0 && raw === `You see: ${r.floor.map((i) => i.name).join(", ")}.`) {
      const tokens = floorTokens(r);
      return { lane: "world", kind: "items", text: joinTokens(tokens), tokens };
    }
    if (raw.startsWith("Here: ")) {
      const tokens = hereTokens(r, ctx.self);
      if (tokens && joinTokens(tokens) === line) return { lane: "world", kind: "people", text: line, tokens };
    }
  }
  // A room's echo, heard as "» text": the room's voice. Neither a player nor
  // the world ever starts a line with the mark, so whatever follows it is the
  // room's own words (heard from another's command, or in its own reply) and
  // is drawn as narration, never as anyone's speech.
  if (raw.startsWith(ECHO_MARK)) return narration(raw.slice(ECHO_MARK.length));
  const spoken = heardEntry(raw, rooms, ctx.self);
  if (spoken) return logLine(spoken, false);
  if (REFUSALS.some((re) => re.test(raw))) return { lane: "world", kind: "refusal", text: line };
  const option = optionLine(raw, ctx.room);
  if (option) return option;
  const said = ctx.said ?? null;
  if (ctx.self !== null && said !== null && said !== "" && raw.startsWith("You say: ") && oneLine(raw.slice("You say: ".length)) === oneLine(said)) {
    return { lane: "world", kind: "say", who: { name: cleanName(ctx.self), agent: false }, text: cleanLine(raw.slice("You say: ".length)) };
  }
  return { lane: "world", kind: "prose", text: line };
}

/** Classify a Do output (lines split on \n; empty lines dropped). */
export function classifyOutput(lines: readonly string[], ctx: ClassifyContext): LineInit[] {
  return lines.filter((l) => l.trim() !== "").map((l) => classifyLine(l, ctx));
}
