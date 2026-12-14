// unknown → the world's types, with hand-written guards (docs/design-web.md
// §3.4): no `any`, no schema library. Integers must be safe integers; one bad
// field makes the whole read a DecodeError.

import type {
  Exit, FlagReport, Item, JournalEntry, LogEntry, LogKind, Player, Presence, Progress, Resident, Room, RoomSummary, World,
} from "./types.ts";

export class DecodeError extends Error {
  override readonly name = "DecodeError";
  readonly at: string;
  constructor(at: string, what: string) {
    super(`${at}: ${what}`);
    this.at = at;
  }
}

type Obj = Readonly<Record<string, unknown>>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

class Fields {
  private readonly o: Obj;
  private readonly at: string;
  constructor(v: unknown, at: string) {
    if (!isObj(v)) throw new DecodeError(at, "not an object");
    this.o = v;
    this.at = at;
  }
  /** An own property: for the fields a newer world adds (old data lacks them). */
  has(k: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.o, k);
  }
  private get(k: string): unknown {
    if (!Object.prototype.hasOwnProperty.call(this.o, k)) throw new DecodeError(`${this.at}.${k}`, "missing");
    return this.o[k];
  }
  str(k: string): string {
    const v = this.get(k);
    if (typeof v !== "string") throw new DecodeError(`${this.at}.${k}`, "not a string");
    return v;
  }
  int(k: string): number {
    const v = this.get(k);
    if (typeof v !== "number" || !Number.isSafeInteger(v)) throw new DecodeError(`${this.at}.${k}`, "not a safe integer");
    return v;
  }
  bool(k: string): boolean {
    const v = this.get(k);
    if (typeof v !== "boolean") throw new DecodeError(`${this.at}.${k}`, "not a boolean");
    return v;
  }
  strs(k: string): string[] {
    return this.list(k, (v, at) => {
      if (typeof v !== "string") throw new DecodeError(at, "not a string");
      return v;
    });
  }
  list<T>(k: string, each: (v: unknown, at: string) => T): T[] {
    const v = this.get(k);
    if (!Array.isArray(v)) throw new DecodeError(`${this.at}.${k}`, "not an array");
    return (v as unknown[]).map((x, i) => each(x, `${this.at}.${k}[${String(i)}]`));
  }
  raw(k: string): unknown {
    return this.get(k);
  }
}

function exit(v: unknown, at: string): Exit {
  const f = new Fields(v, at);
  return { dir: f.str("dir"), to: f.str("to"), slug: f.str("slug") };
}

function presence(v: unknown, at: string): Presence {
  const f = new Fields(v, at);
  return { name: f.str("name"), agent: f.bool("agent") };
}

export function decodeItem(v: unknown, at: string): Item {
  const f = new Fields(v, at);
  return { serial: f.int("serial"), kind: f.str("kind"), name: f.str("name"), note: f.str("note"), issuer: f.str("issuer") };
}

const LOG_KINDS: readonly LogKind[] = ["say", "emote", "solved", "echo"];

function logEntry(v: unknown, at: string): LogEntry {
  const f = new Fields(v, at);
  const kind = f.str("kind");
  if (!(LOG_KINDS as readonly string[]).includes(kind)) throw new DecodeError(`${at}.kind`, "unknown log kind");
  const e = { h: f.int("h"), name: f.str("name"), kind: kind as LogKind, text: f.str("text"), agent: f.bool("agent") };
  if (kind !== "echo") return { ...e, by: "" };
  // The room's words: the world writes them under no name (and no AI badge),
  // with the actor in `by`. Anything else is not an echo the world wrote.
  if (e.name !== "") throw new DecodeError(`${at}.name`, "an echo has no speaker");
  if (e.agent) throw new DecodeError(`${at}.agent`, "an echo has no speaker");
  return { ...e, by: f.str("by") };
}

export function decodeRoom(v: unknown, at = "room"): Room {
  const f = new Fields(v, at);
  return {
    path: f.str("path"), slug: f.str("slug"), title: f.str("title"), blurb: f.str("blurb"),
    owner: f.str("owner"), offer: f.str("offer"), scene: f.str("scene"), state: f.str("state"),
    verbs: f.strs("verbs"), exits: f.list("exits", exit), x: f.int("x"), y: f.int("y"),
    placed: f.bool("placed"), listed: f.bool("listed"), open: f.bool("open"),
    here: f.list("here", presence), hereCount: f.int("hereCount"), hereMore: f.bool("hereMore"),
    floor: f.list("floor", decodeItem), log: f.list("log", logEntry),
    visits: f.int("visits"), uniques: f.int("uniques"), solves: f.int("solves"), tips: f.int("tips"),
    firstSolvers: f.strs("firstSolvers"), flags: f.int("flags"), registered: f.int("registered"),
    jar: f.str("jar"), handler: f.bool("handler"), describe: f.bool("describe"),
  };
}

export function decodeRoomSummary(v: unknown, at = "rooms[]"): RoomSummary {
  const f = new Fields(v, at);
  return {
    slug: f.str("slug"), path: f.str("path"), title: f.str("title"), owner: f.str("owner"),
    x: f.int("x"), y: f.int("y"), placed: f.bool("placed"), count: f.int("count"),
    listed: f.bool("listed"), visits: f.int("visits"), solves: f.int("solves"),
  };
}

function resident(v: unknown, at: string): Resident | null {
  if (v === null) return null;
  const f = new Fields(v, at);
  return { kind: f.str("kind"), model: f.str("model"), operator: f.str("operator"), session: f.str("session"), declared: f.int("declared") };
}

function lift(v: unknown, at: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new DecodeError(at, "not an index");
  return v;
}

function progress(v: unknown, at: string): Progress {
  const f = new Fields(v, at);
  return { room: f.str("room"), visits: f.int("visits"), solved: f.bool("solved"), flags: f.strs("flags") };
}

export function decodePlayer(v: unknown, at = "player"): Player {
  const f = new Fields(v, at);
  const trail = f.strs("trail");
  // wave 4 (additive): the rooms reached by a lift, absent from older worlds.
  // The world only lifts the pen between two rooms, so an index is past the
  // first room, inside the trail, and after the one before it.
  const lifts = f.has("lifts") ? f.list("lifts", lift) : [];
  lifts.forEach((i, k) => {
    if (i < 1 || i >= trail.length || (k > 0 && i <= (lifts[k - 1] ?? 0))) throw new DecodeError(`${at}.lifts[${String(k)}]`, "not a step of the trail");
  });
  return {
    name: f.str("name"), address: f.str("address"), room: f.str("room"), slug: f.str("slug"),
    inventory: f.list("inventory", decodeItem), solves: f.int("solves"), trail, lifts,
    resident: resident(f.raw("resident"), `${at}.resident`),
    joined: f.int("joined"), last: f.int("last"), commands: f.int("commands"),
    // the freeze pass (additive): absent from a world deployed before it, such as Onyx's
    progress: f.has("progress") ? f.list("progress", progress) : null,
  };
}

export function decodeWorld(v: unknown, at = "world"): World {
  const f = new Fields(v, at);
  return {
    version: f.str("version"), path: f.str("path"), admin: f.str("admin"), spawn: f.str("spawn"),
    policy: f.str("policy"), successor: f.str("successor"), offeredPolicy: f.str("offeredPolicy"),
    offeredSuccessor: f.str("offeredSuccessor"), rooms: f.int("rooms"), players: f.int("players"),
    items: f.int("items"), height: f.int("height"),
  };
}

export function decodeJournalEntry(v: unknown, at: string): JournalEntry {
  const f = new Fields(v, at);
  const raw = f.raw("attrs");
  if (!isObj(raw)) throw new DecodeError(`${at}.attrs`, "not an object");
  const attrs: [string, string][] = [];
  for (const [k, val] of Object.entries(raw)) {
    if (typeof val !== "string") throw new DecodeError(`${at}.attrs.${k}`, "not a string");
    attrs.push([k, val]);
  }
  return { h: f.int("h"), type: f.str("type"), attrs: Object.fromEntries(attrs) };
}

function flagReport(v: unknown, at: string): FlagReport {
  const f = new Fields(v, at);
  return { h: f.int("h"), name: f.str("name"), reason: f.str("reason") };
}

function list<T>(v: unknown, at: string, each: (x: unknown, at: string) => T): T[] {
  if (!Array.isArray(v)) throw new DecodeError(at, "not an array");
  return (v as unknown[]).map((x, i) => each(x, `${at}[${String(i)}]`));
}

/** Parse a read's JSON text; "null" → null. */
export function parseJSON(text: string, at: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new DecodeError(at, "invalid JSON");
  }
}

export const decodeRooms = (v: unknown): RoomSummary[] => list(v, "rooms", decodeRoomSummary);
export const decodeJournal = (v: unknown): JournalEntry[] => list(v, "journal", decodeJournalEntry);
export const decodeFlags = (v: unknown): FlagReport[] | null => (v === null ? null : list(v, "flags", flagReport));
export const decodeRoomOrNull = (v: unknown): Room | null => (v === null ? null : decodeRoom(v));
export const decodePlayerOrNull = (v: unknown): Player | null => (v === null ? null : decodePlayer(v));
