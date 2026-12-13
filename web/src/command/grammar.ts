// The parts of the world's grammar (gno/p/nym-warren001/grammar/v1) the
// client needs to route and to answer ghosts: verb synonyms, directions,
// say/emote prefixes, articles dropped. The chain parses for real.

export interface Cmd {
  readonly verb: string;
  readonly args: readonly string[];
  /** say / emote text */
  readonly text: string;
  readonly raw: string;
}

const CANON: Readonly<Record<string, string>> = {
  l: "look", x: "examine", inspect: "examine", i: "inventory", inv: "inventory",
  get: "take", grab: "take", "pick up": "take", "put down": "drop",
  walk: "go", move: "go", travel: "go", "?": "help",
};

const DIRS: Readonly<Record<string, string>> = {
  n: "north", north: "north", s: "south", south: "south", e: "east", east: "east", w: "west", west: "west",
  ne: "northeast", northeast: "northeast", nw: "northwest", northwest: "northwest",
  se: "southeast", southeast: "southeast", sw: "southwest", southwest: "southwest",
  u: "up", up: "up", d: "down", down: "down", in: "in", out: "out",
};

export const canon = (w: string): string => CANON[w.toLowerCase()] ?? w.toLowerCase();
export const direction = (w: string): string | null => DIRS[w.toLowerCase()] ?? null;

/** The world's own verbs (grammar.Builtin), plus every @-command. */
export function isBuiltin(verb: string): boolean {
  return ["look", "go", "say", "emote", "who", "inventory", "examine", "take", "drop", "give", "home", "help"].includes(verb) || verb.startsWith("@");
}

const ARTICLES = new Set(["a", "an", "the"]);

function norm(w: string): string {
  return w.replace(/[.,!?;:]+$/, "").toLowerCase();
}

export function parse(input: string): Cmd {
  const raw = input.trim();
  if (raw === "") return { verb: "", args: [], text: "", raw };
  let verb: string, rest: string;
  if (raw.startsWith("'") || raw.startsWith('"')) {
    verb = "say";
    rest = raw.slice(1);
  } else if (raw.startsWith(":")) {
    verb = "emote";
    rest = raw.slice(1);
  } else {
    const m = /^(\S+)\s*([\s\S]*)$/.exec(raw);
    verb = norm(m?.[1] ?? raw) || (m?.[1] ?? raw);
    rest = m?.[2] ?? "";
  }
  if (verb === "pick" || verb === "put") {
    const m = /^(\S+)\s*([\s\S]*)$/.exec(rest);
    const phrase = `${verb} ${norm(m?.[1] ?? "")}`;
    if (Object.hasOwn(CANON, phrase)) {
      verb = phrase;
      rest = m?.[2] ?? "";
    }
  }
  let args = rest.split(/\s+/).map(norm).filter((w) => w !== "" && !ARTICLES.has(w));
  const dir = direction(verb);
  if (dir !== null) {
    verb = "go";
    args = [dir, ...args];
  }
  verb = canon(verb);
  const first = args.at(0);
  if (verb === "go" && first !== undefined) {
    const d = direction(first);
    if (d !== null) args = [d, ...args.slice(1)];
  }
  const text = verb === "say" || verb === "emote" ? rest.trim() : "";
  return { verb, args, text, raw };
}

/** Commands a session key may not send: the world refuses them (master only). */
export function needsMaster(cmd: Cmd): boolean {
  return cmd.verb === "give" || cmd.verb === "drop";
}
