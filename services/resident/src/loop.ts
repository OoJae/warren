// The resident's loop. Each tick it reads its session (and stops cleanly
// if the session has expired or was revoked), reads its player and room,
// and asks itself whether anything calls for a decision: a question, a
// newcomer, a first visit, a quiet spell long enough to walk on. Only then,
// and only if the day's pacing leaves room for it, is a brain asked; and
// only a command that passes the allowlist, the quiet rule and the echo
// guard is simulated and sent, within what its pool has left, at most one
// every [min, max] interval seconds.
//
// Replies to people (greetings, answers) and the resident's own initiative
// (looking, lighting lamps, walking) draw on separate pools (limits.ts):
// the check comes after the room is read, so a newcomer is greeted and a
// question answered at any hour, from the share kept for them. A pool that
// cannot pay holds only its own kind of command: an errand of its own that
// must wait never holds up a reply.

import { WarrenTxError, cleanChainText, gnot } from "@warren/session-signer";

import type { Brain } from "./brain/types.ts";
import { OverBudget, paidFee, stopOf, type Budget, type Receipt, type Sender, type StopError, type StopReason } from "./chain/sender.ts";
import type { PlayerView, RoomView, WorldReader } from "./chain/world.ts";
import { clipText, cleanText, validateCommand } from "./command.ts";
import { declarationMismatch, type RunLimits } from "./config.ts";
import { drawnFrom, echoOf, wordsOf, type EchoSources } from "./echo.ts";
import { calledModel, counted, nextDelayMs, paceWaitMs, poolLeft, today, type Pool } from "./limits.ts";
import { names, noteReplies, observer, type Memory, type Observation } from "./observe.ts";
import { travelogueMarkdown, type Counters, type Store } from "./store.ts";

export type EndReason =
  | "done" | "aborted" | "runtime" | "not-joined" | "not-declared" | "label-mismatch" | "off-pin" | "world-moved" | "failures"
  | "model-unavailable" | StopReason;

export interface RunResult {
  readonly reason: EndReason;
  readonly message: string;
  readonly actions: number;
}

export interface LoopDeps {
  readonly sender: Sender;
  readonly reader: WorldReader;
  readonly brain: Brain;
  readonly store: Store;
  readonly limits: RunLimits;
  /** The resident's player name. */
  readonly name: string;
  /** ms */
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly rng: () => number;
  readonly log: (line: string) => void;
  readonly signal?: AbortSignal;
  /** Stay in this room (its slug) for the whole run: greet, answer, never walk. */
  readonly pin?: string;
  /** Print a status line this often (ms); it is always printed at the start and at the stop. */
  readonly statusEveryMs?: number;
  /** The brain's own fixed phrases, which the echo guard lets it say. */
  readonly ownPhrases?: readonly string[];
  /** Stop after sending this many commands. */
  readonly maxActions?: number;
  readonly maxRuntimeMs?: number;
  /** Stop after this many ticks (tests). */
  readonly maxTicks?: number;
}

/**
 * Exit codes: 0 done or stopped on request, 10 session expired, 11 spend
 * limit, 12 session missing, 13 not joined, not declared, or declared as
 * another brain, 14 the model cannot be used, 15 not in its pinned room,
 * 16 five failed commands in a row, 17 the world moved to a successor,
 * 1 other. 10 to 17 need the operator: restarting would not change them.
 */
export function exitCode(reason: EndReason): number {
  switch (reason) {
    case "done": case "aborted": case "runtime": return 0;
    case "session-expired": return 10;
    case "spend-limit": return 11;
    case "session-missing": return 12;
    case "not-declared": case "not-joined": case "label-mismatch": return 13;
    case "model-unavailable": return 14;
    case "off-pin": return 15;
    case "failures": return 16;
    case "world-moved": return 17;
    default: return 1;
  }
}

/** Consecutive failed commands after which the resident stops rather than keep paying fees. */
export const MAX_FAILURES = 5;
/** Bad requests to the model in a row after which it stops: the request itself is wrong. */
export const MAX_BAD_REQUESTS = 5;
/**
 * What a command is expected to cost before any has been sent (a say's fee
 * and deposit at most, measured on gnodev): a pool must have this before a
 * brain is asked. After that, the most any of its last few commands cost.
 */
export const TYPICAL_COMMAND_UGNOT = 35_000n;
const COST_MEMORY = 5;
/** Longest pause after model or read failures in a row. */
const MAX_BACKOFF_MS = 15 * 60_000;
/** While reads keep failing, say so at most this often. */
const READ_FAILURE_NOTE_MS = 10 * 60_000;
const MAX_NOTES = 3;
/** Others' lines kept as sources of what it said (Memory.quoted), at most. */
const MAX_QUOTED = 400;

const short = (s: string, n = 160): string => cleanText(s).slice(0, n);
const mgas = (g: bigint | null): string => (g === null ? "?" : `${(Number(g) / 1e6).toFixed(2)}M`);
const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const hhmm = (ms: number): string => `${new Date(ms).toISOString().slice(11, 16)} UTC`;

/** "6d 23h", "5h 10m", "12m". */
export function span(sec: number): string {
  if (sec <= 0) return "0m";
  const d = Math.floor(sec / 86_400);
  const h = Math.floor((sec % 86_400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${String(d)}d ${String(h)}h` : h > 0 ? `${String(h)}h ${String(m)}m` : `${String(m)}m`;
}

export interface StatusInput {
  readonly name: string;
  readonly brain: Brain;
  readonly pin: string | undefined;
  readonly here: string;
  readonly budget: Budget | null;
  readonly counters: Counters;
  readonly limits: RunLimits;
  readonly now: number;
}

/** One line for an operator: who, where, when the session ends, what is left today. */
export function statusLine(s: StatusInput): string {
  const who = `${s.name} [AI] ${s.brain.kind === "scripted" ? "scripted" : s.brain.name} (declared ${s.brain.declaration.kind}, "${s.brain.declaration.model}")`;
  const where = s.pin !== undefined ? `pinned to ${s.pin}, standing in ${s.here || "?"}` : `roaming, standing in ${s.here || "?"}`;
  const b = s.budget;
  const session = b
    ? `session expires ${iso(b.session.expiresAt * 1000)} (${span(b.session.expiresAt - b.now)} left), its allowance ${gnot(b.left)} GNOT`
    : "session not read yet";
  const c = today(s.counters, s.now);
  const spent = BigInt(c.spentUgnot);
  const dayLeft = s.limits.dailySpendUgnot > spent ? s.limits.dailySpendUgnot - spent : 0n;
  const day = `today ${String(c.actions)} of ${String(s.limits.dailyActions)} commands, ${gnot(spent)} of ${gnot(s.limits.dailySpendUgnot)} GNOT spent (${gnot(dayLeft)} left)`;
  const r = poolLeft(c, s.limits, "reply", s.now);
  const o = poolLeft(c, s.limits, "own", s.now);
  const metered = s.brain.kind !== "scripted";
  const calls = metered ? ` / ${String(r.calls)} model calls` : "";
  const pools = `free now: replies ${String(r.actions)} commands / ${gnot(r.spendUgnot)} GNOT${calls}` +
    (s.limits.replyReserve < 1 ? `, own ${String(o.actions)} / ${gnot(o.spendUgnot)} GNOT${metered ? ` / ${String(o.calls)} model calls` : ""}` : "");
  const model = metered ? `; ${String(c.calls)} of ${String(s.limits.dailyModelCalls)} model calls today` : "";
  return `status: ${who}; ${where}; ${session}; ${day}${model}; ${pools}`;
}

type Preflight = { readonly stop: RunResult } | { readonly budget: Budget; readonly player: PlayerView };

/**
 * Before the first tick: the resident acts only as a joined AI resident,
 * declared with the key it holds and with the kind and model of the brain
 * it is about to run (the label cannot be withdrawn, so a run that would
 * contradict it does not start), standing in its pinned room if it has one.
 */
export async function preflightCheck(d: Pick<LoopDeps, "sender" | "reader" | "brain" | "pin">): Promise<Preflight> {
  const stop = (reason: EndReason, message: string): Preflight => ({ stop: { reason, message, actions: 0 } });
  const world = await d.reader.world();
  if (world.successor !== "") return stop("world-moved", `The Warren has moved to ${world.successor}.`);
  const player = await d.reader.player(d.sender.master);
  if (!player) return stop("not-joined", `${d.sender.master} has not joined this world: run the Join step of setup.`);
  if (!player.resident) {
    return stop("not-declared", `${player.name} is not a declared AI resident. Run the DeclareResident step of setup: the resident never acts without the [AI] label.`);
  }
  if (player.resident.session !== d.sender.sessionAddress) {
    return stop("not-declared", `${player.name} is declared with session key ${player.resident.session || "(none)"}, not this one (${d.sender.sessionAddress}). Declare again with this key.`);
  }
  const mismatch = declarationMismatch(player.resident, d.brain.declaration);
  if (mismatch !== null) {
    return stop("label-mismatch",
      `${player.name}'s label on chain does not match this run: ${mismatch}. A resident never speaks under a label that is not true, ` +
      `and a declaration cannot be withdrawn, so it will not start. Run the brain the declaration names, or update the declaration ` +
      `with your main key (\`commands --brain ${d.brain.kind}\` prints the DeclareResident line).`);
  }
  if (d.pin !== undefined && player.slug !== d.pin) {
    return stop("off-pin", `${player.name} stands in ${player.slug || "no room"}, not ${d.pin}. Pinned, it never walks: move it there with your main key, or pin it where it stands (--pin ${player.slug}).`);
  }
  try {
    return { budget: await d.sender.budget(), player };
  } catch (e) {
    const s = stopOf(e);
    if (s) return stop(s.reason, s.message);
    throw e;
  }
}

export async function preflight(d: Pick<LoopDeps, "sender" | "reader" | "brain" | "pin">): Promise<RunResult | null> {
  const p = await preflightCheck(d);
  return "stop" in p ? p.stop : null;
}

function addNote(mem: Memory, slug: string, note: string): void {
  const room = mem.rooms[slug];
  const n = clipText(cleanText(note));
  if (!room || n === "" || room.notes.includes(n)) return;
  mem.rooms[slug] = { ...room, notes: [...room.notes, n].slice(-MAX_NOTES) };
}

/**
 * The world's own quotes of the resident's earlier lines, as words: "You say:
 * <text>" for a say, "<name> <text>." for an emote. Only the world writes a
 * reply line in these shapes (a line someone else said is "bob says: ...").
 */
function ownQuotes(obs: Observation, room: RoomView, me: string): Set<string> {
  const lines = [
    ...obs.history.map((h) => /^(say|emote) (.*)$/su.exec(h.command)).filter((m) => m !== null).map((m) => ({ verb: m[1] ?? "", text: m[2] ?? "" })),
    ...room.log.filter((e) => e.name === me && (e.kind === "say" || e.kind === "emote")).map((e) => ({ verb: e.kind, text: e.text })),
  ];
  return new Set(lines.map((l) => wordsOf(l.verb === "say" ? `You say: ${l.text}` : `${me} ${l.text}`).join(" ")));
}

/** A world reply without the lines that only quote the resident's own earlier lines. */
function withoutOwnQuotes(reply: string, quotes: ReadonlySet<string>): string {
  return reply.split("\n").filter((line) => !quotes.has(wordsOf(line).join(" "))).join("\n");
}

/**
 * What the echo guard compares a command with: the room's untrusted lines
 * against the resident's own material. Its own earlier lines are not its own
 * material: they may carry two words of a player's line each, and counting
 * them as its own would let a model grow a player's line two words a turn.
 * The world's replies quote them back ("You say: ..."), so those quotes are
 * left out of the untrusted text instead; a player's own line is never cut.
 * Others' lines its recent commands took words from (`quoted`) stay
 * untrusted after they have left the room, so those commands cannot be put
 * together into such a line later.
 */
export function echoSources(obs: Observation, room: RoomView, me: string, ownPhrases: readonly string[], quoted: readonly string[] = []): EchoSources {
  const quotes = ownQuotes(obs, room, me);
  return {
    untrusted: [
      ...quoted,
      ...room.log.filter((e) => e.name !== me).map((e) => e.text),
      ...obs.events.map((e) => e.text),
      withoutOwnQuotes(obs.lastReply, quotes),
      ...obs.history.map((h) => withoutOwnQuotes(h.reply, quotes)),
    ],
    trusted: [
      obs.room.title, obs.room.blurb, obs.room.verbs.join(" "), ...obs.room.floor,
      ...obs.room.exits.map((e) => `${e.dir} ${e.title}`), ...obs.routes.map((r) => r.title), ...obs.map.map((m) => m.title),
      ...ownPhrases,
    ],
    names: [me, ...obs.room.here.map((p) => p.name), ...obs.events.map((e) => e.name), ...obs.newcomers, ...obs.questions.map((q) => q.name)],
  };
}

/**
 * Remember the lines a command just sent took words from, and forget those
 * no command in its history took words from any more (Memory.quoted).
 */
function noteQuoted(mem: Memory, texts: readonly string[], now: number): void {
  const oldest = Date.parse(mem.history[0]?.at ?? "");
  const since = Number.isFinite(oldest) ? oldest : now;
  const fresh = new Set(texts);
  mem.quoted = [...mem.quoted.filter((q) => q.at >= since && !fresh.has(q.text)), ...[...fresh].map((text) => ({ at: now, text }))].slice(-MAX_QUOTED);
}

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

export async function runResident(d: LoopDeps): Promise<RunResult> {
  const first = await preflightCheck(d);
  if ("stop" in first) {
    d.log(`not starting (${first.stop.reason}): ${first.stop.message}`);
    return first.stop;
  }
  // A model brain checks once that its credentials and model work: a run that
  // cannot call its model stops now, not when the first person arrives.
  if (d.brain.check) {
    const f = await d.brain.check(d.signal);
    if (f?.kind === "fatal") {
      const message = `the model cannot be used: ${f.reason}`;
      d.log(`not starting (model-unavailable): ${message}`);
      await d.store.journal({ kind: "stop", reason: "model-unavailable", message, actions: 0 });
      return { reason: "model-unavailable", message, actions: 0 };
    }
    if (f) d.log(`could not check the model before starting (${f.kind}): ${f.reason}; starting anyway`);
  }

  const mem = await d.store.loadMemory();
  let counters = today(await d.store.loadCounters(), d.now());
  const ob = observer({ reader: d.reader, master: d.sender.master, name: d.name, limits: d.limits, now: d.now, ...(d.pin !== undefined ? { pin: d.pin } : {}) });
  const started = d.now();
  const pollMs = d.limits.pollSec * 1000;
  let budget: Budget = first.budget;
  let here = first.player.slug;
  let nextAt = started;
  let actions = 0;
  let failures = 0;
  let ticks = 0;
  let modelFailures = 0;
  let badRequests = 0;
  let modelRetryAt = 0;
  let readFailures = 0;
  let readNotedAt = Number.NEGATIVE_INFINITY;
  let holdNoted = "";
  // A pool that cannot pay for what it was asked holds its own kind of command until then;
  // nextAt (the pause after a command) holds everything.
  const heldUntil: Record<Pool, number> = { reply: 0, own: 0 };
  const deferredNoted = new Map<string, number>();
  let lastStatusAt = started;
  const warned = new Set<string>();
  const aborted = (): boolean => d.signal?.aborted === true;
  // What the last few commands of each pool cost: the next one is expected to cost as much.
  const costs: Record<Pool, bigint[]> = { reply: [], own: [] };
  const expected = (pool: Pool): bigint => costs[pool].reduce((a, b) => (b > a ? b : a), costs[pool].length > 0 ? 0n : TYPICAL_COMMAND_UGNOT);

  // Model calls are counted and paced; asking the scripted brain costs nothing.
  const metered = d.brain.kind !== "scripted";
  const status = (): string => statusLine({ name: d.name, brain: d.brain, pin: d.pin, here, budget, counters, limits: d.limits, now: d.now() });
  d.log(status());

  /** Whether a go left the resident where it was (a free read; the reply's words if the read fails). */
  const stayed = async (from: string, reply: string): Promise<boolean> => {
    try {
      const p = await d.reader.player(d.sender.master);
      if (p) return p.slug === from;
    } catch {
      // fall through
    }
    return /can't go that way|that way is closed/iu.test(reply);
  };

  const finish = async (reason: EndReason, message: string): Promise<RunResult> => {
    await d.store.saveMemory(mem);
    if (here !== "") await d.store.travelogue(travelogueMarkdown(d.name, mem, here));
    await d.store.journal({ kind: "stop", reason, message, actions });
    if (reason === "session-expired") {
      d.log(`SESSION EXPIRED: ${message} ${d.name} cannot act until a new session is granted: revoke the old one, run setup --force for a new key, grant it, and declare the resident again with that key.`);
    }
    d.log(`stopped (${reason}): ${message}`);
    d.log(status());
    return { reason, message, actions };
  };

  const backoff = (n: number): number => Math.min(MAX_BACKOFF_MS, pollMs * 2 ** Math.max(0, Math.min(n - 1, 20)));

  /** A read failed: say so (not on every tick), and pause longer the longer it lasts. */
  const readFailed = async (what: string, e: unknown): Promise<void> => {
    readFailures++;
    if (d.now() - readNotedAt >= READ_FAILURE_NOTE_MS) {
      readNotedAt = d.now();
      d.log(`cannot read ${what} (${plural(readFailures, "failure", "failures")} in a row): ${e instanceof Error ? e.message : String(e)}`);
    }
    await d.sleep(backoff(readFailures));
  };

  /**
   * A periodic session whose allowance ran out refills at the end of its
   * period: rest until then instead of stopping, if that is before it
   * expires. Returns the time to wait, or null to stop.
   */
  const refillWait = async (stop: StopError): Promise<number | null> => {
    if (stop.reason !== "spend-limit") return null;
    const b = await d.sender.budget().catch(() => budget);
    const s = b.session;
    if (s.spendPeriod <= 0) return null;
    const refill = Math.max((s.spendReset + s.spendPeriod) * 1000, d.now() + 60_000);
    if (s.expiresAt > 0 && refill >= s.expiresAt * 1000) return null;
    return refill - d.now();
  };

  for (;;) {
    if (aborted()) {
      const why: unknown = d.signal?.reason;
      return finish("aborted", `asked to stop${typeof why === "string" ? ` (${why})` : ""}`);
    }
    if (d.maxRuntimeMs !== undefined && d.now() - started >= d.maxRuntimeMs) return finish("runtime", "ran for the time it was given");
    if (d.maxActions !== undefined && actions >= d.maxActions) return finish("done", `sent ${String(actions)} commands`);
    if (d.maxTicks !== undefined && ticks >= d.maxTicks) return finish("done", `ran ${String(ticks)} ticks`);
    ticks++;
    if (d.statusEveryMs !== undefined && d.statusEveryMs > 0 && d.now() - lastStatusAt >= d.statusEveryMs) {
      lastStatusAt = d.now();
      d.log(status());
    }
    // The session's end is known: stop there even if the node cannot be read.
    if (budget.session.expiresAt > 0 && d.now() >= budget.session.expiresAt * 1000) {
      return finish("session-expired", `The session expired at ${new Date(budget.session.expiresAt * 1000).toISOString()}.`);
    }

    const wait = nextAt - d.now();
    if (wait > 0) {
      await d.sleep(Math.min(wait, pollMs));
      continue;
    }
    counters = today(counters, d.now());

    // The session first: an expired or revoked session stops the resident before any brain is asked.
    try {
      budget = await d.sender.budget();
      if (readFailures > 0) d.log(`reads work again after ${plural(readFailures, "failure", "failures")}`);
      readFailures = 0;
    } catch (e) {
      const stop = stopOf(e);
      if (stop) return finish(stop.reason, stop.message);
      await readFailed("the session", e);
      continue;
    }
    // A day before the session ends, and again an hour before (once, if both come at once).
    const left = budget.session.expiresAt - budget.now;
    const due = budget.session.expiresAt <= 0 ? null : left < 3600 ? "1h" : left < 86_400 ? "1d" : null;
    if (due !== null && !warned.has(due)) {
      warned.add(due);
      warned.add("1d");
      d.log(`the session expires in ${span(left)} (${iso(budget.session.expiresAt * 1000)}): grant a new one before then to keep ${d.name} running`);
    }

    let seen;
    try {
      seen = await ob.look(mem, budget.height);
    } catch (e) {
      await readFailed("the room", e);
      continue;
    }
    const { obs, room, deferred } = seen;
    here = obs.room.slug;
    for (const who of deferred) {
      if (d.now() - (deferredNoted.get(who) ?? Number.NEGATIVE_INFINITY) < 3600_000) continue;
      deferredNoted.set(who, d.now());
      d.log(`${who} has had ${String(d.limits.repliesPerPlayerHour)} replies in the last hour: their questions wait until they are under that`);
    }
    if (d.pin !== undefined && here !== d.pin) return finish("off-pin", `${d.name} is in ${here}, not ${d.pin}; pinned, it never walks back on its own.`);
    if (obs.triggers.length === 0) {
      await d.sleep(pollMs);
      continue;
    }

    // Pacing, before any brain is asked: people from the share kept for them, the rest evenly.
    // A model brain also needs a model call left on the pool's line.
    const forPeople = obs.triggers.includes("question") || obs.triggers.includes("newcomer");
    const pool: Pool = forPeople ? "reply" : "own";
    const free = poolLeft(counters, d.limits, pool, d.now());
    if (free.actions < 1 || free.spendUgnot < expected(pool) || (metered && free.calls < 1) || d.now() < heldUntil[pool]) {
      const until = Math.max(d.now() + paceWaitMs(counters, d.limits, pool, d.now(), expected(pool), metered), heldUntil[pool]);
      const key = `${pool}|${String(until)}`;
      if (holdNoted !== key) {
        holdNoted = key;
        const what = forPeople
          ? `holding ${[obs.questions.length > 0 ? plural(obs.questions.length, "question", "questions") : "", obs.newcomers.length > 0 ? plural(obs.newcomers.length, "newcomer", "newcomers") : ""].filter((x) => x !== "").join(" and ")}: the share kept for replies is used for now`
          : `own initiative (${obs.triggers.join(", ")}) is paced`;
        d.log(`${what}; room for one more command at ${hhmm(until)}`);
        await d.store.journal({ kind: "paced", pool, room: here, triggers: obs.triggers, until: new Date(until).toISOString(), counters });
      }
      await d.sleep(Math.max(1000, Math.min(until - d.now(), pollMs)));
      continue;
    }
    if (d.now() < modelRetryAt) {
      await d.sleep(Math.min(modelRetryAt - d.now(), pollMs));
      continue;
    }

    const decision = await d.brain.decide(obs, d.signal);
    if (metered) {
      // Every call counts, whatever came of it: what the model costs is bounded by the day's line.
      counters = calledModel(counters, pool);
      await d.store.saveCounters(counters);
    }
    if (aborted()) continue; // a model call cut short by a stop: not a failure
    if (decision.failure) {
      const f = decision.failure;
      modelFailures++;
      if (f.kind === "bad-request") badRequests++;
      await d.store.journal({ kind: "model-failure", failure: f.kind, reason: f.reason, room: here, triggers: obs.triggers, source: decision.source });
      d.log(`model failed (${f.kind}): ${f.reason}; ${d.name} says nothing this turn`);
      if (f.kind === "fatal") return finish("model-unavailable", `the model cannot be used: ${f.reason}`);
      if (badRequests >= MAX_BAD_REQUESTS) return finish("model-unavailable", `${String(badRequests)} requests in a row were refused as bad requests (${f.reason})`);
      // An answer it could not use is let go; a call that never got through is offered again after a pause.
      if (f.kind !== "transient") ob.consume(mem, obs, "");
      modelRetryAt = d.now() + backoff(modelFailures);
      await d.store.saveMemory(mem);
      continue;
    }
    modelFailures = 0;
    badRequests = 0;

    const proposed = decision.command.trim();
    const sources = echoSources(obs, room, d.name, d.ownPhrases ?? [], mem.quoted.map((q) => q.text));
    const settle = async (answered: readonly string[] = []): Promise<void> => {
      ob.consume(mem, obs, proposed, answered);
      // The travelogue is for people to read: a note that repeats a player's words is not kept.
      if (decision.note !== "" && echoOf(decision.note, sources) === null) addNote(mem, obs.room.slug, decision.note);
      await d.store.saveMemory(mem);
      await d.store.travelogue(travelogueMarkdown(d.name, mem, here));
    };
    if (proposed === "") {
      await settle();
      await d.store.journal({ kind: "wait", room: here, triggers: obs.triggers, source: decision.source, why: decision.why });
      await d.sleep(pollMs);
      continue;
    }
    const drop = async (reason: string, proposedText: string): Promise<void> => {
      await settle();
      d.log(`dropped ${JSON.stringify(short(proposedText, 80))}: ${reason}`);
      await d.store.journal({ kind: "drop", room: here, proposed: short(proposedText, 300), reason, source: decision.source });
      await d.sleep(pollMs);
    };
    const verdict = validateCommand(proposed, obs.ctx);
    if (!verdict.ok) {
      await drop(verdict.reason, proposed);
      continue;
    }
    const speaks = verdict.verb === "say" || verdict.verb === "emote";
    if (speaks && obs.quiet) {
      await drop("quiet rule", verdict.command);
      continue;
    }
    const echoed = echoOf(speaks ? verdict.text : verdict.args.join(" "), sources);
    if (echoed !== null) {
      await drop(`repeats a player's words ("${echoed.slice(0, 40)}")`, verdict.command);
      continue;
    }

    // Which pool pays. A say or emote that names someone who asked or just
    // arrived is a reply to them; so is a say made when people called for
    // this decision (a model may greet without a name): then it answers all
    // of them. Pinned, the resident has no errands of its own: whatever it
    // does when people call (a look, an examine, a wave) is part of replying,
    // and counts as a reply to them. Roaming, anything else (a look, a walk,
    // lighting a lamp) is its own.
    const people = [...new Set([...obs.questions.map((q) => q.name), ...obs.newcomers])];
    const named = speaks ? people.filter((n) => names(verdict.text, n)) : [];
    const payer: Pool = named.length > 0 || (forPeople && (verdict.verb === "say" || d.pin !== undefined)) ? "reply" : "own";
    const to = payer === "reply" ? (named.length > 0 ? named : people) : [];
    const room4 = poolLeft(counters, d.limits, payer, d.now());
    if (room4.actions < 1 || room4.spendUgnot <= 0n) {
      const until = d.now() + Math.max(1000, paceWaitMs(counters, d.limits, payer, d.now(), expected(payer)));
      heldUntil[payer] = until;
      // The brain chose its own errand over the people waiting: let it go. It holds up
      // no reply: the next people who call are offered to the brain again.
      if (payer === "own") await settle();
      await d.store.journal({ kind: "paced", pool: payer, room: here, command: verdict.command, until: new Date(until).toISOString() });
      d.log(`${here}> ${verdict.command}  -- not sent: the ${payer === "reply" ? "replies'" : "own"} share is used for now (room at ${hhmm(until)})`);
      await d.sleep(pollMs);
      continue;
    }

    let receipt: Receipt;
    try {
      receipt = await d.sender.act(verdict.command, { maxSpendUgnot: room4.spendUgnot });
    } catch (e) {
      if (e instanceof OverBudget) {
        // Nothing was signed. Not dealt with yet: offered again once the pool can pay for
        // it. Only that pool waits: the other may still act meanwhile.
        const until = d.now() + Math.max(1000, paceWaitMs(counters, d.limits, payer, d.now(), e.needUgnot));
        heldUntil[payer] = until;
        await d.store.journal({ kind: "paced", pool: payer, room: here, command: verdict.command, needUgnot: e.needUgnot, ceilingUgnot: e.ceilingUgnot, until: new Date(until).toISOString() });
        d.log(`${here}> ${verdict.command}  -- not sent: ${e.message} (again at ${hhmm(until)})`);
        await d.sleep(pollMs);
        continue;
      }
      await settle();
      const stop = stopOf(e);
      if (stop) {
        const rest = await refillWait(stop);
        if (rest === null) return finish(stop.reason, stop.message);
        nextAt = d.now() + rest;
        d.log(`the session's allowance is used up for this period: resting until ${iso(nextAt)}, when it refills`);
        await d.store.journal({ kind: "rest", reason: stop.reason, message: stop.message, until: new Date(nextAt).toISOString() });
        continue;
      }
      if (e instanceof WarrenTxError && (e.code === "network" || e.code === "timeout")) {
        d.log(`network trouble, will try again: ${e.message}`);
        await d.sleep(pollMs);
        continue;
      }
      const message = e instanceof Error ? e.message : String(e);
      const code = e instanceof WarrenTxError ? e.code : "error";
      // A transaction that failed inside a block still paid its fee.
      if (e instanceof WarrenTxError && e.hash !== null) counters = counted(counters, paidFee(e), payer);
      await d.store.saveCounters(counters);
      ob.record(mem, here, verdict.command, `(not done: ${message})`);
      await d.store.journal({
        kind: "refused", room: here, command: verdict.command, code, message, pool: payer,
        world: e instanceof WarrenTxError && e.worldText !== null ? cleanChainText(e.worldText, 300) : undefined,
        hash: e instanceof WarrenTxError ? e.hash ?? e.sentHash ?? undefined : undefined,
      });
      d.log(`${here}> ${verdict.command}  -- not done (${code}): ${short(message)}`);
      failures = code === "world-refusal" || code === "room-panic" || code === "deposit-cap" ? failures : failures + 1;
      if (failures >= MAX_FAILURES) return finish("failures", `${String(failures)} commands in a row failed; stopping rather than keep paying`);
      nextAt = d.now() + nextDelayMs(d.limits, d.rng);
      await d.store.saveMemory(mem);
      continue;
    }

    await settle(to);
    actions++;
    failures = 0;
    counters = counted(counters, receipt.feeUgnot + receipt.depositUgnot, payer);
    costs[payer] = [...costs[payer], receipt.feeUgnot + receipt.depositUgnot].slice(-COST_MEMORY);
    await d.store.saveCounters(counters);
    if (payer === "reply") noteReplies(mem, to, d.now());
    ob.record(mem, here, verdict.command, receipt.reply);
    noteQuoted(mem, drawnFrom(speaks ? verdict.text : verdict.args.join(" "), sources), d.now());
    if (verdict.verb === "go" && (await stayed(here, receipt.reply))) {
      // A locked door, a gate, a note on the ladder: remember the way as closed.
      mem.blocked = [...new Set([...mem.blocked, `${here} ${verdict.args[0] ?? ""}`])];
    }
    await d.store.journal({
      kind: "act", room: here, command: verdict.command, source: decision.source, why: decision.why, triggers: obs.triggers, pool: payer,
      reply: receipt.reply.slice(0, 2000), hash: receipt.hash, height: receipt.height,
      gasSimulated: receipt.gasSimulated, gasWanted: receipt.gasWanted, gasUsed: receipt.gasUsed,
      feeUgnot: receipt.feeUgnot, depositUgnot: receipt.depositUgnot,
    });
    d.log(`${here}> ${verdict.command}   [${decision.source}; ${payer === "reply" ? "reply" : "own"}; gas ${mgas(receipt.gasSimulated)} sim, ${mgas(receipt.gasWanted)} wanted; fee ${gnot(receipt.feeUgnot)} GNOT${receipt.depositUgnot > 0n ? `, deposit ${gnot(receipt.depositUgnot)} GNOT` : ""}]`);
    for (const line of receipt.reply.split("\n").slice(0, 12)) d.log(`    ${short(line, 200)}`);
    await d.store.saveMemory(mem);
    nextAt = d.now() + nextDelayMs(d.limits, d.rng);
  }
}
