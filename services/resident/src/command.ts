// The resident's allowlist. Whatever a brain proposes (a language model or
// the scripted fallback) passes through validateCommand before anything is
// signed: exactly one world command, one of say, emote, look, go (or a bare
// direction), examine, help, or a verb the current room declared, with
// length caps. Anything else is dropped, never "fixed up" into something
// the brain did not ask for.
//
// The parsing mirrors the world's own grammar
// (gno/p/nym-warren001/grammar/v1/grammar.gno): synonyms, compass points,
// 'say and :emote, trailing punctuation and articles. The command that is
// finally sent is rebuilt in canonical form from the parsed pieces, so what
// the world parses is exactly what was validated here.

/** grammar.MaxRaw: the world reads at most this many bytes of a command. */
export const MAX_RAW = 200;
/** grammar's maxText: what one say or emote can carry. */
export const MAX_TEXT = 140;
/** Arguments a room verb or an examine may take. */
export const MAX_ARGS = 4;
/** Bytes of one argument word. */
export const MAX_WORD = 24;
/** Input longer than this is garbage, not a command to clip. */
const MAX_INPUT = 1000;

/** The world's built-in verbs (grammar.Builtin, less the @-commands). */
export const WORLD_BUILTINS: ReadonlySet<string> = new Set([
  "look", "go", "say", "emote", "who", "inventory", "examine", "take", "drop", "give", "home", "help",
]);

/** The world verbs a resident may use. take, drop, give, home, who, inventory and every @-command are left out. */
export const BASE_VERBS: readonly string[] = ["say", "emote", "look", "go", "examine", "help"];

const DIRECTIONS: Readonly<Record<string, string>> = {
  n: "north", north: "north", s: "south", south: "south", e: "east", east: "east", w: "west", west: "west",
  ne: "northeast", northeast: "northeast", nw: "northwest", northwest: "northwest",
  se: "southeast", southeast: "southeast", sw: "southwest", southwest: "southwest",
  u: "up", up: "up", d: "down", down: "down", in: "in", out: "out",
};

// Every synonym grammar.canon knows, so that a room that happens to declare
// "get" or "grab" cannot lead the resident into the world's take.
const SYNONYMS: Readonly<Record<string, string>> = {
  l: "look", x: "examine", inspect: "examine", i: "inventory", inv: "inventory", get: "take", grab: "take",
  walk: "go", move: "go", travel: "go", "?": "help",
};

const ARG_WORD = /^[a-z0-9][a-z0-9'-]*$/u;
const VERB_WORD = /^[a-z][a-z0-9-]*$/u;
// A tm2 address (bech32, "g1" and 38 more) anywhere in spoken text.
const ADDRESS = /\bg1[02-9ac-hj-np-z]{38}\b/iu;
const LINK = /:\/\/|\bwww\./iu;

export interface CommandContext {
  /** The exits of the room the resident stands in, as RoomJSON names them. */
  readonly exits: readonly string[];
  /** The room's own verbs (roomVerbs): only rooms with a listed handler answer them. */
  readonly roomVerbs: readonly string[];
}

export type Verdict =
  | { readonly ok: true; readonly command: string; readonly verb: string; readonly args: readonly string[]; readonly text: string }
  | { readonly ok: false; readonly reason: string };

const enc = new TextEncoder();
export const byteLength = (s: string): number => enc.encode(s).length;

/**
 * The verbs a room answers that the resident may use: those it declared
 * that are not the world's own, and only if the room runs a handler and is
 * listed (otherwise the world never hands them to it).
 */
export function roomVerbs(declared: readonly string[], answering: boolean): string[] {
  if (!answering) return [];
  const out: string[] = [];
  for (const v of declared) {
    const w = v.toLowerCase();
    if (VERB_WORD.test(w) && byteLength(w) <= MAX_WORD && !WORLD_BUILTINS.has(w) && !out.includes(w)) out.push(w);
  }
  return out;
}

/**
 * Text that goes into a say or emote: line separators become spaces,
 * controls, bidi overrides and invisible characters go, runs of white space
 * collapse. (The world cleans again; this keeps what is validated equal to
 * what is shown.)
 */
export function cleanText(s: string): string {
  return s
    .replace(/[\u2028\u2029\t]/gu, " ")
    // eslint-disable-next-line no-control-regex -- stripping controls is the point
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** At most `max` bytes of UTF-8, cut at a word boundary where one is near, never inside a character. */
export function clipText(s: string, max = MAX_TEXT): string {
  if (byteLength(s) <= max) return s;
  let out = "";
  for (const ch of s) {
    if (byteLength(out + ch) > max - 3) break;
    out += ch;
  }
  const space = out.lastIndexOf(" ");
  if (space > max / 2) out = out.slice(0, space);
  return `${out.replace(/[\s,;:]+$/u, "")}...`;
}

function norm(w: string): string {
  return w.replace(/[.,!?;:]+$/u, "").toLowerCase();
}

function words(s: string): string[] {
  return s.split(/\s+/u).map(norm).filter((w) => w !== "" && w !== "a" && w !== "an" && w !== "the");
}

function argsOk(args: readonly string[]): string | null {
  if (args.length > MAX_ARGS) return `at most ${MAX_ARGS} words after the verb`;
  for (const a of args) {
    if (!ARG_WORD.test(a)) return `"${a.slice(0, 24)}" is not a plain word`;
    if (byteLength(a) > MAX_WORD) return "a word is too long";
  }
  return null;
}

const no = (reason: string): Verdict => ({ ok: false, reason });

function yes(verb: string, args: readonly string[], text = ""): Verdict {
  const command = text !== "" ? `${verb} ${text}` : [verb, ...args].join(" ");
  if (byteLength(command) > MAX_RAW) return no(`longer than ${MAX_RAW} bytes`);
  return { ok: true, command, verb, args, text };
}

/** Validate one proposed command against the allowlist and the room. */
export function validateCommand(input: unknown, ctx: CommandContext): Verdict {
  if (typeof input !== "string") return no("not a string");
  if (/[\r\n\u2028\u2029]/u.test(input.trim())) return no("more than one line");
  if (input.length > MAX_INPUT) return no("far too long");
  const line = input.trim();
  if (line === "") return no("empty");

  let verb: string;
  let rest: string;
  const first = line[0];
  if (first === "'" || first === '"') {
    verb = "say";
    rest = line.slice(1);
  } else if (first === ":") {
    verb = "emote";
    rest = line.slice(1);
  } else {
    const m = /^(\S+)\s*([\s\S]*)$/u.exec(line);
    const raw = m?.[1] ?? "";
    rest = m?.[2] ?? "";
    verb = norm(raw);
    if (verb === "" && raw.includes("?")) verb = "?";
  }
  verb = SYNONYMS[verb] ?? verb;
  let args = words(rest);
  // grammar.Parse reads "pick up" as take and "put down" as drop.
  if ((verb === "pick" && args[0] === "up") || (verb === "put" && args[0] === "down")) {
    return no(`"${verb} ${args[0]}" is the world's ${verb === "pick" ? "take" : "drop"}`);
  }
  const dir = DIRECTIONS[verb];
  if (dir !== undefined) {
    verb = "go";
    args = [dir, ...args];
  }

  switch (verb) {
    case "say":
    case "emote": {
      const text = clipText(cleanText(rest));
      if (text === "") return no(`${verb} needs words`);
      if (ADDRESS.test(text)) return no("spoken text may not carry an address");
      if (LINK.test(text)) return no("spoken text may not carry a link");
      return yes(verb, [], text);
    }
    case "look": {
      if (args.length === 0 || (args.length === 1 && ["around", "here", "room"].includes(args[0] ?? ""))) return yes("look", []);
      const what = args[0] === "at" ? args.slice(1) : args;
      if (what.length === 0) return yes("look", []);
      const bad = argsOk(what);
      return bad ? no(bad) : yes("examine", what);
    }
    case "examine": {
      if (args.length === 0) return no("examine what?");
      const bad = argsOk(args);
      return bad ? no(bad) : yes("examine", args);
    }
    case "go": {
      if (args.length !== 1) return no("go takes one exit");
      const exit = DIRECTIONS[args[0] ?? ""] ?? args[0] ?? "";
      const exits = ctx.exits.map((e) => e.toLowerCase());
      if (!exits.includes(exit)) return no(`no exit "${exit.slice(0, 24)}" here`);
      return yes("go", [exit]);
    }
    case "help":
      return yes("help", []);
    default: {
      if (verb.startsWith("@")) return no("@-commands are not on the allowlist");
      if (!ctx.roomVerbs.includes(verb)) return no(`"${verb.slice(0, 24)}" is not on the allowlist here`);
      const bad = argsOk(args);
      return bad ? no(bad) : yes(verb, args);
    }
  }
}

/** Example command shapes allowed in a room, for the brain's prompt. */
export function allowedShapes(ctx: CommandContext): string[] {
  const shapes = ["say <words>", "emote <action>", "look", "examine <thing>", "help"];
  for (const e of ctx.exits) shapes.push(`go ${e}`);
  for (const v of ctx.roomVerbs) shapes.push(`${v} [words]`);
  return shapes;
}
