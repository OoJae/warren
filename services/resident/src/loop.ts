// The resident's loop. Each tick it reads its session (and stops cleanly
// if the session has expired or cannot pay), reads its player and room, and
// asks itself whether anything calls for a decision: a question, a
// newcomer, a first visit, a quiet spell long enough to walk on. Only then
// is a brain asked, and only a command that passes the allowlist, the
// quiet rule and the daily caps is simulated and sent, at most one every
// [min, max] interval seconds.

import { WarrenTxError, cleanChainText, gnot } from "@warren/session-signer";

import type { Brain } from "./brain/types.ts";
import { stopOf, type Receipt, type Sender, type StopReason } from "./chain/sender.ts";
import type { WorldReader } from "./chain/world.ts";
import { clipText, cleanText, validateCommand } from "./command.ts";
import type { RunLimits } from "./config.ts";
import { capReached, counted, msUntilNextDay, nextDelayMs, today } from "./limits.ts";
import { observer, type Memory } from "./observe.ts";
import { travelogueMarkdown, type Store } from "./store.ts";

export type EndReason = "done" | "aborted" | "runtime" | "not-joined" | "not-declared" | "world-moved" | "failures" | StopReason;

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
  /** Stop after sending this many commands. */
  readonly maxActions?: number;
  readonly maxRuntimeMs?: number;
  /** Stop after this many ticks (tests). */
  readonly maxTicks?: number;
}

/** Consecutive failed commands after which the resident stops rather than keep paying fees. */
export const MAX_FAILURES = 5;
const MAX_NOTES = 3;

const short = (s: string, n = 160): string => cleanText(s).slice(0, n);
const mgas = (g: bigint | null): string => (g === null ? "?" : `${(Number(g) / 1e6).toFixed(2)}M`);

/** Before the first tick: the resident acts only as a joined, declared AI resident holding the key that was declared. */
export async function preflight(d: Pick<LoopDeps, "sender" | "reader">): Promise<RunResult | null> {
  const world = await d.reader.world();
  if (world.successor !== "") return { reason: "world-moved", message: `The Warren has moved to ${world.successor}.`, actions: 0 };
  const player = await d.reader.player(d.sender.master);
  if (!player) return { reason: "not-joined", message: `${d.sender.master} has not joined this world: run the Join step of setup.`, actions: 0 };
  if (!player.resident) {
    return { reason: "not-declared", message: `${player.name} is not a declared AI resident. Run the DeclareResident step of setup: the resident never acts without the [AI] label.`, actions: 0 };
  }
  if (player.resident.session !== d.sender.sessionAddress) {
    return {
      reason: "not-declared",
      message: `${player.name} is declared with session key ${player.resident.session || "(none)"}, not this one (${d.sender.sessionAddress}). Declare again with this key.`,
      actions: 0,
    };
  }
  try {
    await d.sender.budget();
  } catch (e) {
    const stop = stopOf(e);
    if (stop) return { reason: stop.reason, message: stop.message, actions: 0 };
    throw e;
  }
  return null;
}

function addNote(mem: Memory, slug: string, note: string): void {
  const room = mem.rooms[slug];
  const n = clipText(cleanText(note));
  if (!room || n === "" || room.notes.includes(n)) return;
  mem.rooms[slug] = { ...room, notes: [...room.notes, n].slice(-MAX_NOTES) };
}

export async function runResident(d: LoopDeps): Promise<RunResult> {
  const first = await preflight(d);
  if (first) return first;

  const mem = await d.store.loadMemory();
  let counters = today(await d.store.loadCounters(), d.now());
  const ob = observer({ reader: d.reader, master: d.sender.master, name: d.name, limits: d.limits, now: d.now });
  const started = d.now();
  const pollMs = d.limits.pollSec * 1000;
  let nextAt = started;
  let actions = 0;
  let failures = 0;
  let ticks = 0;
  let here = "";
  let capNoted = "";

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
    d.log(`stopped (${reason}): ${message}`);
    return { reason, message, actions };
  };

  for (;;) {
    if (d.signal?.aborted === true) return finish("aborted", "asked to stop");
    if (d.maxRuntimeMs !== undefined && d.now() - started >= d.maxRuntimeMs) return finish("runtime", "ran for the time it was given");
    if (d.maxActions !== undefined && actions >= d.maxActions) return finish("done", `sent ${String(actions)} commands`);
    if (d.maxTicks !== undefined && ticks >= d.maxTicks) return finish("done", `ran ${String(ticks)} ticks`);
    ticks++;

    const wait = nextAt - d.now();
    if (wait > 0) {
      await d.sleep(Math.min(wait, pollMs));
      continue;
    }
    counters = today(counters, d.now());
    const cap = capReached(counters, d.limits);
    if (cap) {
      if (capNoted !== counters.day) {
        capNoted = counters.day;
        d.log(`daily ${cap === "actions" ? `action cap (${String(d.limits.dailyActions)})` : `spend cap (${gnot(d.limits.dailySpendUgnot)} GNOT)`} reached; resting until 00:00 UTC`);
        await d.store.journal({ kind: "cap", cap, counters });
      }
      await d.sleep(Math.min(msUntilNextDay(d.now()), Math.max(pollMs, 60_000)));
      continue;
    }

    // The session first: an expired or spent session stops the resident before any brain is asked.
    let height: number;
    try {
      height = (await d.sender.budget()).height;
    } catch (e) {
      const stop = stopOf(e);
      if (stop) return finish(stop.reason, stop.message);
      d.log(`cannot read the session: ${e instanceof Error ? e.message : String(e)}`);
      await d.sleep(pollMs);
      continue;
    }
    let seen;
    try {
      seen = await ob.look(mem, height);
    } catch (e) {
      d.log(`cannot read the room: ${e instanceof Error ? e.message : String(e)}`);
      await d.sleep(pollMs);
      continue;
    }
    const { obs } = seen;
    here = obs.room.slug;
    if (obs.triggers.length === 0) {
      await d.sleep(pollMs);
      continue;
    }

    const decision = await d.brain.decide(obs);
    const proposed = decision.command.trim();
    ob.consume(mem, obs, proposed);
    if (decision.note !== "") addNote(mem, obs.room.slug, decision.note);
    await d.store.saveMemory(mem);
    await d.store.travelogue(travelogueMarkdown(d.name, mem, here));
    if (proposed === "") {
      await d.store.journal({ kind: "wait", room: here, triggers: obs.triggers, source: decision.source, why: decision.why });
      await d.sleep(pollMs);
      continue;
    }
    const verdict = validateCommand(proposed, obs.ctx);
    if (!verdict.ok) {
      d.log(`dropped ${JSON.stringify(short(proposed, 80))}: ${verdict.reason}`);
      await d.store.journal({ kind: "drop", room: here, proposed: short(proposed, 300), reason: verdict.reason, source: decision.source });
      await d.sleep(pollMs);
      continue;
    }
    if ((verdict.verb === "say" || verdict.verb === "emote") && obs.quiet) {
      await d.store.journal({ kind: "drop", room: here, proposed: verdict.command, reason: "quiet rule", source: decision.source });
      await d.sleep(pollMs);
      continue;
    }

    let receipt: Receipt;
    try {
      receipt = await d.sender.act(verdict.command);
    } catch (e) {
      const stop = stopOf(e);
      if (stop) return finish(stop.reason, stop.message);
      if (e instanceof WarrenTxError && (e.code === "network" || e.code === "timeout")) {
        d.log(`network trouble, will try again: ${e.message}`);
        await d.sleep(pollMs);
        continue;
      }
      const message = e instanceof Error ? e.message : String(e);
      const code = e instanceof WarrenTxError ? e.code : "error";
      if (e instanceof WarrenTxError && e.hash !== null) counters = counted(counters, 0n);
      await d.store.saveCounters(counters);
      ob.record(mem, here, verdict.command, `(not done: ${message})`);
      await d.store.journal({
        kind: "refused", room: here, command: verdict.command, code, message,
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

    actions++;
    failures = 0;
    counters = counted(counters, receipt.feeUgnot + receipt.depositUgnot);
    await d.store.saveCounters(counters);
    ob.record(mem, here, verdict.command, receipt.reply);
    if (verdict.verb === "go" && (await stayed(here, receipt.reply))) {
      // A locked door, a gate, a note on the ladder: remember the way as closed.
      mem.blocked = [...new Set([...mem.blocked, `${here} ${verdict.args[0] ?? ""}`])];
    }
    await d.store.journal({
      kind: "act", room: here, command: verdict.command, source: decision.source, why: decision.why, triggers: obs.triggers,
      reply: receipt.reply.slice(0, 2000), hash: receipt.hash, height: receipt.height,
      gasSimulated: receipt.gasSimulated, gasWanted: receipt.gasWanted, gasUsed: receipt.gasUsed,
      feeUgnot: receipt.feeUgnot, depositUgnot: receipt.depositUgnot,
    });
    d.log(`${here}> ${verdict.command}   [${decision.source}; gas ${mgas(receipt.gasSimulated)} sim, ${mgas(receipt.gasWanted)} wanted; fee ${gnot(receipt.feeUgnot)} GNOT${receipt.depositUgnot > 0n ? `, deposit ${gnot(receipt.depositUgnot)} GNOT` : ""}]`);
    for (const line of receipt.reply.split("\n").slice(0, 12)) d.log(`    ${short(line, 200)}`);
    await d.store.saveMemory(mem);
    nextAt = d.now() + nextDelayMs(d.limits, d.rng);
  }
}
