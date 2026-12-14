// The ghost interpreter (docs/design-web.md §1.3): what a visitor without a
// player can do, answered in the client from RoomJSON, with no transaction.

import type { Network } from "../config/networks.ts";
import { joinTerms } from "../config/site.ts";
import type { Room, RoomSummary } from "../world/types.ts";
import type { LineInit, Token } from "../terminal/types.ts";
import { sourceUrl } from "../world/links.ts";
import { clean, cleanName, cleanNote, cleanTitle } from "../text/sanitize.ts";
import { plural } from "../text/format.ts";
import { type Cmd, isBuiltin } from "./grammar.ts";
import { hereTokens, lookLines } from "./look.ts";

export type GhostResult =
  | { readonly kind: "lines"; readonly lines: readonly LineInit[] }
  /** walk through this exit: the caller checks the destination is reachable, then navigates */
  | { readonly kind: "go"; readonly exit: string; readonly slug: string }
  | { readonly kind: "client"; readonly command: "play" | "map" | "clear" | "history" | "build" };

export interface GhostContext {
  readonly room: Room;
  readonly net: Network;
  /** WorldJSON.players, when known */
  readonly players: number | null;
  /** the directory, when loaded: titles for @exits */
  readonly directory: readonly RoomSummary[] | null;
  readonly spawnPath: string | null;
  readonly spawnSlug: string | null;
}

const sys = (text: string, tokens?: Token[]): LineInit => (tokens ? { lane: "client", kind: "system", text, tokens } : { lane: "client", kind: "system", text });
const hint = (text: string, tokens?: Token[]): LineInit => (tokens ? { lane: "client", kind: "hint", text, tokens } : { lane: "client", kind: "hint", text });
const refusal = (text: string): LineInit => ({ lane: "world", kind: "refusal", text });

export const GHOST_NUDGE = "Ghosts can look and walk. Type play to join.";

/** The answer to anything a ghost cannot do: a hint, with play clickable. */
export function nudge(): LineInit {
  return hint(GHOST_NUDGE, [{ text: "Ghosts can look and walk. Type " }, { text: "play", act: { run: "play" } }, { text: " to join." }]);
}

const joinText = (tokens: readonly Token[]): string => tokens.map((t) => t.text).join("");

export function playHint(): LineInit {
  const tokens: Token[] = [
    { text: "You're a ghost: walk with n/s/e/w or the exits under the scene. Type " },
    { text: "play", act: { run: "play" } },
    ...joinTerms(),
  ];
  return hint(joinText(tokens), tokens);
}

export function ghostHelp(room: Room): LineInit[] {
  const lines = [
    sys("You're a ghost: you can look around and walk, but not touch, take or talk."),
    sys("Move: n, s, e, w, ne, nw, se, sw, u, d, in, out (or go <exit>), or click an exit under the scene."),
    sys("Look: look, who, @exits (where each exit leads), @source (this room's code), map."),
  ];
  if (room.listed && room.handler) {
    const own = room.verbs.filter((v) => !isBuiltin(v)).map((v) => cleanName(v));
    if (own.length > 0) lines.push(sys(`This room answers players who: ${own.join(", ")}.`));
  }
  lines.push(playHint());
  return lines;
}

function exitsLines(ctx: GhostContext): LineInit[] {
  const { room, directory } = ctx;
  if (room.exits.length === 0) return [{ lane: "world", kind: "prose", text: "There are no exits." }];
  return room.exits.map((e): LineInit => {
    const dest = directory?.find((r) => r.path === e.to) ?? null;
    const dir = cleanName(e.dir);
    if (e.slug === "") return { lane: "world", kind: "prose", text: `${dir} → ${e.to}` };
    const reachable = dest === null ? true : dest.listed || dest.path === ctx.spawnPath;
    if (!reachable) return { lane: "world", kind: "prose", text: `${dir} → ${e.slug} (unlisted), closed` };
    const label = dest ? cleanTitle(dest.title) : e.slug;
    const tokens: Token[] = [{ text: dir, act: { go: e.dir } }, { text: ` → ${label} (${e.slug})` }];
    return { lane: "world", kind: "prose", text: joinText(tokens), tokens };
  });
}

function whoLines(ctx: GhostContext): LineInit[] {
  const here = hereTokens(ctx.room, null);
  const out: LineInit[] = [here
    ? { lane: "world", kind: "people", text: joinText(here), tokens: here }
    : { lane: "world", kind: "prose", text: "Nobody is here right now." }];
  if (ctx.players !== null) out.push({ lane: "world", kind: "prose", text: `${plural(ctx.players, "player", "players")} in the Warren.` });
  return out;
}

function sourceLines(ctx: GhostContext): LineInit[] {
  const url = sourceUrl(ctx.net, ctx.room.path);
  if (url === null && ctx.net.gnowebUrl === null) return [sys(`This room is ${ctx.room.path}. ${ctx.net.label} runs no gnoweb, so there is no page of its code to link to.`)];
  if (url === null) return [sys("This room's path is not one Warren can link to.")];
  const tokens: Token[] = [{ text: `This room is ${ctx.room.path} — read its code at ` }, { text: url, act: { href: url } }];
  return [sys(joinText(tokens), tokens)];
}

/** A ghost may read what lies on the floor (RoomJSON carries each item's note), as examine would print it. */
function examine(args: readonly string[], ctx: GhostContext): LineInit[] {
  const want = args.filter((a) => a !== "my").join(" ");
  if (want === "") return [refusal("Examine what?")];
  const room = ctx.room;
  const visible = room.listed || room.path === ctx.spawnPath;
  const item = visible
    ? room.floor.find((i) => i.name.toLowerCase() === want) ?? room.floor.find((i) => i.kind === want)
    : undefined;
  // Not the world refusing: what a ghost can't do yet, said once, in Warren's own voice (A8).
  if (!item) return [hint("A ghost can only look closely at what lies on the floor."), nudge()];
  const maker = ctx.directory?.find((r) => r.path === item.issuer);
  const made = maker ? (maker.listed ? cleanTitle(maker.title) : `${maker.slug} (unlisted)`) : item.issuer;
  return [{
    lane: "world", kind: "prose",
    text: `${clean(item.name, 32)} — ${cleanName(item.kind)} #${String(item.serial)}, made by ${made} (${item.issuer}). ${cleanNote(item.note)}`.trim(),
  }];
}

/** Answer a parsed command for a ghost. `cmd.verb === ""` (an empty line) shows the hint. */
export function ghost(cmd: Cmd, ctx: GhostContext): GhostResult {
  const lines = (ls: LineInit[]): GhostResult => ({ kind: "lines", lines: ls });
  switch (cmd.verb) {
    case "":
      return lines([playHint()]);
    case "play": case "join":
      return { kind: "client", command: "play" };
    case "map":
      return { kind: "client", command: "map" };
    case "build":
      return { kind: "client", command: "build" };
    case "clear": case "cls":
      return { kind: "client", command: "clear" };
    case "history":
      return { kind: "client", command: "history" };
    case "look":
      if (cmd.args.length === 0 || ["around", "here", "room"].includes(cmd.args[0] ?? "")) return lines(lookLines(ctx.room, null, ctx.spawnPath));
      return lines(examine(cmd.args[0] === "at" ? cmd.args.slice(1) : cmd.args, ctx));
    case "examine":
      return lines(examine(cmd.args, ctx));
    case "help":
      return lines(ghostHelp(ctx.room));
    case "who":
      return lines(whoLines(ctx));
    case "@exits":
      return lines(exitsLines(ctx));
    case "@source":
      return lines(sourceLines(ctx));
    case "@whoami":
      return lines([sys("You are a ghost: nobody yet. Type play to join.")]);
    case "home":
      return ctx.spawnPath === ctx.room.path
        ? lines(lookLines(ctx.room, null, ctx.spawnPath))
        : ctx.spawnSlug === null ? lines([refusal("The way home is lost in the dark.")]) : { kind: "go", exit: "home", slug: ctx.spawnSlug };
    case "go": {
      const want = cmd.args.join(" ");
      if (want === "") return lines([refusal("Go where?")]);
      if (!ctx.room.listed && ctx.room.path !== ctx.spawnPath) return lines([refusal("That way is closed.")]);
      const exit = ctx.room.exits.find((e) => e.dir === want);
      if (!exit) return lines([refusal("You can't go that way.")]);
      if (exit.slug === "") return lines([refusal("That way is closed.")]);
      return { kind: "go", exit: exit.dir, slug: exit.slug };
    }
    default:
      return lines([nudge()]);
  }
}
