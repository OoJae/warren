// What the resident knows when it decides: its own player and room (free
// reads), the lines others said since it last decided, who is new, its
// recent commands and replies, and its travelogue: a map of the rooms it
// has seen, from which it can give directions. The observer also says
// whether anything calls for a decision at all; most ticks nothing does,
// and then no brain is asked and nothing is sent.
//
// Pinned to one room, the resident is offered only questions and
// newcomers (no first look, no lamp, no walk), may use only say, emote,
// look, examine and help (no exits, no room verbs), and learns the rooms
// around it by free reads instead of by walking, so it can still give
// directions.

import { roomVerbs, type CommandContext } from "./command.ts";
import type { RunLimits } from "./config.ts";
import type { LogEntry, PlayerView, Presence, RoomView, WorldReader } from "./chain/world.ts";

export interface RoomNote {
  readonly slug: string;
  readonly title: string;
  readonly path: string;
  readonly blurb: string;
  readonly exits: readonly { readonly dir: string; readonly slug: string }[];
  readonly verbs: readonly string[];
  readonly firstVisit: string;
  readonly lastVisit: string;
  readonly visits: number;
  /** The resident has lit this room's lamp (its first-visit emote). */
  readonly lit: boolean;
  /** Its own travelogue notes, newest last. */
  readonly notes: readonly string[];
}

export interface HistoryEntry {
  readonly at: string;
  readonly room: string;
  readonly command: string;
  readonly reply: string;
}

/** What the resident remembers between ticks and runs (data/memory.json). */
export interface Memory {
  readonly version: 1;
  /** Player name to when it was greeted (ms). */
  greeted: Record<string, number>;
  /** Keys of log lines already shown to a brain. */
  handled: string[];
  history: HistoryEntry[];
  rooms: Record<string, RoomNote>;
  /** When it last sent a command (ms). */
  lastActionAt: number;
  /** "slug exit" pairs that turned out to be closed. */
  blocked: string[];
  /** Player name to when the resident replied to them (ms), within the last hour. */
  replies: Record<string, number[]>;
  /** When a brain was last offered a walk (ms): one it turned down is not offered again until another quiet spell has passed. */
  wanderOfferedAt: number;
  /**
   * Others' lines that a command it sent took words from (ms, text), kept
   * while that command is in its history: a brain sees its recent commands,
   * and could otherwise put such a line back together from them once the
   * line has left the room. The echo guard counts them as others' lines.
   */
  quoted: { at: number; text: string }[];
}

export function emptyMemory(): Memory {
  return { version: 1, greeted: {}, handled: [], history: [], rooms: {}, lastActionAt: 0, blocked: [], replies: {}, wanderOfferedAt: 0, quoted: [] };
}

export interface Event {
  readonly h: number;
  readonly name: string;
  readonly kind: LogEntry["kind"];
  readonly text: string;
  readonly agent: boolean;
}

export interface ExitInfo {
  readonly dir: string;
  readonly to: string;
  /** The destination's title, when the travelogue knows it. */
  readonly title: string;
  readonly visited: boolean;
  /** When the resident was last there (ISO), "" if never. */
  readonly lastVisit: string;
  readonly blocked: boolean;
}

export interface Route {
  readonly slug: string;
  readonly title: string;
  /** Exits to take from here, in order. */
  readonly steps: readonly string[];
}

export type Trigger = "startup" | "question" | "newcomer" | "first-visit" | "wander";

export interface Observation {
  readonly turn: number;
  readonly startup: boolean;
  readonly me: { readonly name: string; readonly solves: number; readonly inventory: readonly string[] };
  readonly room: {
    readonly slug: string;
    readonly title: string;
    readonly blurb: string;
    readonly exits: readonly ExitInfo[];
    /** The room's own verbs that it answers (the world's are always there). */
    readonly verbs: readonly string[];
    readonly floor: readonly string[];
    /** The others here (the resident left out). */
    readonly here: readonly Presence[];
  };
  readonly firstVisit: boolean;
  /** Lines others said or did here since the resident last decided, oldest first, with the room's own narration (kind "echo"). */
  readonly events: readonly Event[];
  readonly questions: readonly { readonly name: string; readonly text: string }[];
  readonly newcomers: readonly string[];
  /** What the world answered to the resident's last command. */
  readonly lastReply: string;
  readonly history: readonly HistoryEntry[];
  readonly map: readonly { readonly slug: string; readonly title: string; readonly exits: readonly string[] }[];
  readonly routes: readonly Route[];
  readonly idleSec: number;
  readonly wanderDue: boolean;
  /** The quiet rule: the resident has spoken too often in a row here; say and emote are dropped. */
  readonly quiet: boolean;
  /** The room the resident is pinned to for this run, if any. */
  readonly pinned?: string;
  readonly ctx: CommandContext;
  readonly triggers: readonly Trigger[];
}

/** Log lines newer than this many blocks count as fresh when the resident starts. */
export const STARTUP_FRESH_BLOCKS = 120;
const MAX_HANDLED = 400;
const MAX_HISTORY = 10;
const GREET_AGAIN_MS = 24 * 3600_000;
const HOUR_MS = 3600_000;
/** Pinned: the rooms around it read for directions, at most this many, again after this long. */
const ATLAS_ROOMS = 16;
const ATLAS_DEPTH = 3;
const ATLAS_EVERY_MS = 30 * 60_000;

export const keyOf = (slug: string, e: LogEntry): string => `${slug}|${String(e.h)}|${e.kind}|${e.name}|${e.text}`;

const QUESTION = /\?|^(how|what|where|who|which|why|when|can|could|is|are|do|does|any|help|hint|stuck|lost)\b/iu;

/** Whether a line names the resident (a whole word, any case). */
export function names(text: string, myName: string): boolean {
  const n = myName.replace(/[^a-z0-9_-]/gu, "");
  return n !== "" && new RegExp(`(^|[^a-z0-9_-])${n}([^a-z0-9_-]|$)`, "iu").test(text);
}

/** The player a line is put to, when it opens with a name: "bob, ..." "bob: ..." "@bob ...". */
export function addressee(text: string): string | null {
  const t = text.trim();
  const m = /^@([a-z][a-z0-9_-]{2,15})(?![a-z0-9_-])/iu.exec(t) ?? /^([a-z][a-z0-9_-]{2,15})\s*[,:]/iu.exec(t);
  return m?.[1]?.toLowerCase() ?? null;
}

/** Whether a line is a question for anyone here, or speaks to the resident by name. */
export function isQuestion(text: string, myName: string): boolean {
  return names(text, myName) || QUESTION.test(text.trim());
}

/**
 * How many of the newest log lines in a row are the resident's own (say or
 * emote); with `sinceH`, only those said at or after that height (lines
 * before it were said to someone who was not yet there).
 */
export function ownStreak(log: readonly LogEntry[], me: string, sinceH = Number.NEGATIVE_INFINITY): number {
  let n = 0;
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i];
    if (!e || e.kind === "echo") continue; // the room's narration of the resident's own commands
    if (e.name !== me || e.h < sinceH) break;
    if (e.kind === "say" || e.kind === "emote") n++;
  }
  return n;
}

/** Shortest walks from `from` to every room the travelogue knows (breadth first over remembered exits). */
export function routesFrom(from: string, rooms: Readonly<Record<string, RoomNote>>, blocked: readonly string[] = []): Route[] {
  const seen = new Map<string, string[]>([[from, []]]);
  const queue = [from];
  while (queue.length > 0) {
    const at = queue.shift() ?? "";
    const steps = seen.get(at) ?? [];
    for (const e of rooms[at]?.exits ?? []) {
      if (e.slug === "" || seen.has(e.slug) || blocked.includes(`${at} ${e.dir}`)) continue;
      seen.set(e.slug, [...steps, e.dir]);
      queue.push(e.slug);
    }
  }
  const out: Route[] = [];
  for (const [slug, steps] of seen) {
    if (slug === from) continue;
    const note = rooms[slug];
    out.push({ slug, title: note?.title ?? slug, steps });
  }
  return out.sort((a, b) => a.steps.length - b.steps.length || a.slug.localeCompare(b.slug));
}

export interface ObserverDeps {
  readonly reader: WorldReader;
  readonly master: string;
  readonly name: string;
  readonly limits: RunLimits;
  /** ms */
  readonly now: () => number;
  /** The slug of the room it stays in, for a pinned resident. */
  readonly pin?: string;
}

/** Replies to `name` in the hour before `now`. */
export function repliesInHour(mem: Memory, name: string, now: number): number {
  return (mem.replies[name] ?? []).filter((t) => now - t < HOUR_MS).length;
}

/** Note that the resident replied to these players now; forget replies older than an hour. */
export function noteReplies(mem: Memory, to: readonly string[], now: number): void {
  const next: Record<string, number[]> = {};
  for (const [n, ts] of Object.entries(mem.replies)) {
    const keep = ts.filter((t) => now - t < HOUR_MS);
    if (keep.length > 0) next[n] = keep;
  }
  for (const n of new Set(to)) next[n] = [...(next[n] ?? []), now];
  mem.replies = next;
}

export interface Seen {
  readonly obs: Observation;
  readonly player: PlayerView;
  readonly room: RoomView;
  /** Players whose questions wait, unhandled, because they have had their replies for this hour. */
  readonly deferred: readonly string[];
}

export interface Observer {
  /** Read the world and build an observation at chain height `height`. */
  look(mem: Memory, height: number): Promise<Seen>;
  /**
   * A brain has been shown `obs` and chose `command` ("" to wait): mark what
   * that dealt with. `answered` are the people a sent reply was for.
   */
  consume(mem: Memory, obs: Observation, command: string, answered?: readonly string[]): void;
  /** Record a command the resident sent and the world's answer. */
  record(mem: Memory, room: string, command: string, reply: string): void;
}

function atlasNote(room: RoomView): RoomNote {
  return {
    slug: room.slug, title: room.title, path: room.path, blurb: room.blurb, exits: room.exits.map((e) => ({ dir: e.dir, slug: e.slug })),
    verbs: [], firstVisit: "", lastVisit: "", visits: 0, lit: false, notes: [],
  };
}

export function observer(d: ObserverDeps): Observer {
  let turn = 0;
  let lastRoom: string | null = null;
  let lastReply = "";
  // Pinned: the rooms around, read (free) instead of walked.
  let atlas: Record<string, RoomNote> = {};
  let atlasAt = Number.NEGATIVE_INFINITY;

  async function readAtlas(from: RoomView): Promise<void> {
    const out: Record<string, RoomNote> = { [from.slug]: atlasNote(from) };
    let frontier = from.exits.map((e) => e.slug).filter((x) => x !== "");
    for (let depth = 0; depth < ATLAS_DEPTH && frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const slug of frontier) {
        if (out[slug] || Object.keys(out).length >= ATLAS_ROOMS) continue;
        const r = await d.reader.room(slug);
        if (!r) continue;
        out[r.slug] = atlasNote(r);
        next.push(...r.exits.map((e) => e.slug).filter((x) => x !== "" && !out[x]));
      }
      frontier = next;
    }
    atlas = out;
    atlasAt = d.now();
  }
  // Players present who joined long ago: not newcomers; not looked up again this run.
  const veterans = new Set<string>();
  // Whether a name is a player's (for questions put to someone else by name).
  const players = new Map<string, boolean>();

  async function isPlayer(name: string, room: RoomView): Promise<boolean> {
    if (room.here.some((p) => p.name === name) || room.log.some((e) => e.name === name)) return true;
    const known = players.get(name);
    if (known !== undefined) return known;
    if (players.size >= 500) players.clear();
    const found = (await d.reader.player(name)) !== null;
    players.set(name, found);
    return found;
  }

  /** A line put to another player by name is theirs to answer, not the resident's. */
  async function forSomeoneElse(text: string, room: RoomView): Promise<boolean> {
    const to = addressee(text);
    return to !== null && to !== d.name && (await isPlayer(to, room));
  }

  function note(mem: Memory, room: RoomView, arrived: boolean): { firstVisit: boolean } {
    const now = new Date(d.now()).toISOString();
    const old = mem.rooms[room.slug];
    mem.rooms[room.slug] = {
      slug: room.slug, title: room.title, path: room.path, blurb: room.blurb,
      exits: room.exits.map((e) => ({ dir: e.dir, slug: e.slug })), verbs: roomVerbs(room.verbs, room.handler && room.listed),
      firstVisit: old?.firstVisit ?? now, lastVisit: now, visits: (old?.visits ?? 0) + (arrived ? 1 : 0),
      lit: old?.lit ?? false, notes: old?.notes ?? [],
    };
    return { firstVisit: old === undefined };
  }

  /** Players here who joined lately and have not been greeted, with the height they joined at. */
  async function newcomers(mem: Memory, room: RoomView, height: number): Promise<{ name: string; joined: number }[]> {
    const out: { name: string; joined: number }[] = [];
    let lookups = 0;
    for (const p of room.here) {
      if (p.agent || p.name === d.name || veterans.has(p.name)) continue;
      const greeted = mem.greeted[p.name];
      if (greeted !== undefined && d.now() - greeted < GREET_AGAIN_MS) continue;
      if (lookups++ >= 6) break;
      const view = await d.reader.player(p.name);
      if (view && view.joined > 0 && height - view.joined <= d.limits.newcomerBlocks) out.push({ name: p.name, joined: view.joined });
      else veterans.add(p.name);
    }
    return out;
  }

  return {
    async look(mem, height) {
      const player = await d.reader.player(d.master);
      if (!player) throw new Error("the operator's account has not joined the world");
      const room = await d.reader.room(player.slug !== "" ? player.slug : player.room);
      if (!room) throw new Error(`the resident's room ${player.slug} is not in the world`);
      const startup = lastRoom === null;
      const arrived = lastRoom !== room.slug;
      lastRoom = room.slug;
      const { firstVisit } = note(mem, room, arrived);
      const pinned = d.pin !== undefined;
      if (pinned && d.now() - atlasAt >= ATLAS_EVERY_MS) {
        try {
          await readAtlas(room);
        } catch {
          atlasAt = d.now(); // keep the old atlas; try again later
        }
      }
      // What it knows of the rooms: walked (memory) and, pinned, read.
      const known: Record<string, RoomNote> = pinned ? { ...atlas, ...mem.rooms } : mem.rooms;
      const overLimit = (who: string): boolean => repliesInHour(mem, who, d.now()) >= d.limits.repliesPerPlayerHour;

      const handled = new Set(mem.handled);
      const events: Event[] = [];
      const questions: { name: string; text: string }[] = [];
      const deferred = new Set<string>();
      for (const e of room.log) {
        if (e.name === d.name || handled.has(keyOf(room.slug, e))) continue;
        if (startup && e.h < height - STARTUP_FRESH_BLOCKS) continue;
        const ev: Event = { h: e.h, name: e.kind === "echo" ? "" : e.name, kind: e.kind, text: e.text, agent: e.agent };
        // Another AI resident is answered only when it names this one: two bots must not chat forever.
        if (e.kind === "say" && (e.agent ? names(e.text, d.name) : isQuestion(e.text, d.name))) {
          if (!names(e.text, d.name) && (await forSomeoneElse(e.text, room))) {
            events.push(ev);
            continue;
          }
          // One player cannot use up what is kept for everyone: past the hourly limit their
          // questions wait, unhandled (not shown to a brain), until they are under it again.
          if (overLimit(e.name)) {
            deferred.add(e.name);
            continue;
          }
          questions.push({ name: e.name, text: e.text });
        }
        events.push(ev);
      }
      const fresh = (await newcomers(mem, room, height)).filter((n) => !overLimit(n.name));
      const verbs = roomVerbs(room.verbs, room.handler && room.listed);
      const exits: ExitInfo[] = room.exits.map((e) => ({
        dir: e.dir, to: e.slug, title: known[e.slug]?.title ?? "", visited: mem.rooms[e.slug] !== undefined,
        lastVisit: mem.rooms[e.slug]?.lastVisit ?? "", blocked: mem.blocked.includes(`${room.slug} ${e.dir}`),
      }));
      const idleSec = mem.lastActionAt === 0 ? Number.POSITIVE_INFINITY : (d.now() - mem.lastActionAt) / 1000;
      const sinceOffer = (d.now() - mem.wanderOfferedAt) / 1000;
      const wanderDue = !pinned && idleSec >= d.limits.wanderAfterSec && sinceOffer >= d.limits.wanderAfterSec && exits.some((e) => !e.blocked);
      const triggers: Trigger[] = [];
      if (startup && !pinned) triggers.push("startup");
      // Under the quiet rule questions and newcomers wait (unhandled) until someone else speaks.
      // Arrivals are not in the room's log, so a newcomer who joined after the resident's
      // last lines has not heard them: for them the streak starts again (each newcomer
      // lifts it for at most maxConsecutiveSays lines).
      const heardNothing = fresh.some((n) => ownStreak(room.log, d.name, n.joined) < d.limits.maxConsecutiveSays);
      const quiet = ownStreak(room.log, d.name) >= d.limits.maxConsecutiveSays && !heardNothing;
      if (questions.length > 0 && !quiet) triggers.push("question");
      if (fresh.length > 0 && !quiet) triggers.push("newcomer");
      // Until its lamp is lit, a room offers a first visit (a brain busy answering keeps it for
      // later; so does the quiet rule, as lighting the lamp is an emote).
      if (!pinned && mem.rooms[room.slug]?.lit !== true && !quiet) triggers.push("first-visit");
      if (wanderDue) triggers.push("wander");

      const obs: Observation = {
        turn: ++turn,
        startup,
        me: { name: player.name, solves: player.solves, inventory: player.inventory },
        room: {
          slug: room.slug, title: room.title, blurb: room.blurb, exits, verbs, floor: room.floor,
          here: room.here.filter((p) => p.name !== d.name),
        },
        firstVisit,
        events,
        questions: questions.slice(-3),
        newcomers: fresh.map((n) => n.name),
        lastReply,
        history: mem.history.slice(-5),
        map: Object.values(known).slice(-24).map((r) => ({ slug: r.slug, title: r.title, exits: r.exits.map((e) => `${e.dir}->${e.slug}`) })),
        routes: routesFrom(room.slug, known, mem.blocked).slice(0, 12),
        idleSec: Number.isFinite(idleSec) ? Math.round(idleSec) : -1,
        wanderDue,
        quiet,
        ...(d.pin !== undefined ? { pinned: d.pin } : {}),
        // Pinned, no exit and no room verb is allowed: it stays, and spends only on people.
        ctx: pinned ? { exits: [], roomVerbs: [] } : { exits: exits.filter((e) => !e.blocked).map((e) => e.dir), roomVerbs: verbs },
        triggers,
      };
      return { obs, player, room, deferred: [...deferred] };
    },

    consume(mem, obs, command, answered = []) {
      if (obs.triggers.includes("wander")) mem.wanderOfferedAt = d.now();
      const room = mem.rooms[obs.room.slug];
      if (!room) return;
      // A question or a newcomer stays pending while the resident is
      // speaking about something else, or may not speak (the quiet rule):
      // once it waits, walks, or names them, they are dealt with (and never
      // offered to a brain again).
      const spoke = /^(say|emote) /u.exec(command) !== null;
      const pending = (who: string): boolean => (spoke || obs.quiet) && !names(command, who) && !answered.includes(who);
      const keys = new Set(mem.handled);
      for (const e of obs.events) {
        if (e.kind === "say" && obs.questions.some((q) => q.name === e.name && q.text === e.text) && pending(e.name)) continue;
        keys.add(keyOf(obs.room.slug, { ...e, by: "" }));
      }
      mem.handled = [...keys].slice(-MAX_HANDLED);
      for (const n of obs.newcomers) if (!pending(n)) mem.greeted[n] = d.now();
      // One lamp per room. A brain that spoke or looked instead keeps the
      // lamp for its next action; one that waited, walked or acted lit it
      // (or passed it by): either way a room is not offered again and again.
      if (obs.triggers.includes("first-visit") && !/^(say|look)\b/u.test(command)) mem.rooms[obs.room.slug] = { ...room, lit: true };
    },

    record(mem, room, command, reply) {
      lastReply = reply;
      mem.history = [...mem.history, { at: new Date(d.now()).toISOString(), room, command, reply: reply.slice(0, 600) }].slice(-MAX_HISTORY);
      mem.lastActionAt = d.now();
    },
  };
}
