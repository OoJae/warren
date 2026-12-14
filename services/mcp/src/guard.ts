// The server's own limits on top of the session's limits on chain: commands
// and spend per UTC day, a pause between commands and a longer one between
// says, and a stop after repeated failures. Counters live in a file next to
// the state file so that a restart does not reset a day. The failure stop
// outlives both a restart and the change of day: only the operator clears
// it, with `warren-mcp reset-failures`. The server
// writes every command it sends or refuses to journal.jsonl (no keys, no
// secrets); dry runs are not written.

import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { gnot } from "@warren/session-signer";

import type { Caps } from "./config.ts";

export interface Counters {
  /** UTC day, YYYY-MM-DD. */
  readonly day: string;
  readonly commands: number;
  /** Fees and deposits sent today (ugnot, as a decimal string). */
  readonly spentUgnot: string;
  /** Unix ms of the last command sent, and of the last say or emote. */
  readonly lastSentMs: number;
  readonly lastSpeechMs: number;
  /** Commands in a row that the chain refused after they were signed. */
  readonly failures: number;
}

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function freshCounters(nowMs: number): Counters {
  return { day: dayOf(nowMs), commands: 0, spentUgnot: "0", lastSentMs: 0, lastSpeechMs: 0, failures: 0 };
}

export interface Guard {
  /** Why a command may not be sent now, or null. */
  check(speech: boolean): Promise<string | null>;
  /** Why a command that would cost `costUgnot` (fee and deposit) may not be sent today, or null. */
  affords(costUgnot: bigint): Promise<string | null>;
  /** After a command was sent and landed. */
  sent(speech: boolean, spentUgnot: bigint): Promise<void>;
  /** After a signed command landed and the chain refused it: its fee was still paid. */
  failed(feeUgnot?: bigint): Promise<void>;
  /** The operator's reset of the failure stop (`warren-mcp reset-failures`). */
  resetFailures(): Promise<void>;
  counters(): Promise<Counters>;
  journal(entry: Readonly<Record<string, unknown>>): Promise<void>;
}

/** A guard whose counters and journal live in `dir` (null: in memory only, for tests and read-only use). */
export function guard(caps: Caps, dir: string | null, now: () => number = Date.now): Guard {
  let mem: Counters | null = null;
  const file = dir === null ? null : join(dir, "counters.json");

  async function load(): Promise<Counters> {
    const t = now();
    if (mem === null && file !== null) {
      try {
        const c = JSON.parse(await readFile(file, "utf8")) as Partial<Counters>;
        if (typeof c.day === "string" && typeof c.commands === "number" && typeof c.spentUgnot === "string" && /^\d{1,20}$/u.test(c.spentUgnot)) {
          mem = { ...freshCounters(t), ...c };
        }
      } catch {
        // no counters yet
      }
    }
    mem ??= freshCounters(t);
    if (mem.day !== dayOf(t)) mem = { ...freshCounters(t), lastSentMs: mem.lastSentMs, lastSpeechMs: mem.lastSpeechMs, failures: mem.failures };
    return mem;
  }

  async function save(c: Counters): Promise<void> {
    mem = c;
    if (file === null || dir === null) return;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, `${JSON.stringify(c)}\n`, { mode: 0o600 });
    await rename(tmp, file);
  }

  return {
    async check(speech) {
      const c = await load();
      const t = now();
      if (c.failures >= caps.maxFailures) {
        return `${String(c.failures)} commands in a row were refused after signing, so this server has stopped sending; a restart does not clear this: its operator reads data/journal.jsonl, then runs \`warren-mcp reset-failures --state <state file>\``;
      }
      if (c.commands >= caps.dailyCommands) return `today's ${String(caps.dailyCommands)} commands are used up; the count resets at 00:00 UTC`;
      if (BigInt(c.spentUgnot) >= caps.dailySpendUgnot) return "today's spending cap is used up; it resets at 00:00 UTC";
      const wait = c.lastSentMs + caps.minIntervalSec * 1000 - t;
      if (wait > 0) return `too soon: wait ${String(Math.ceil(wait / 1000))} s between commands`;
      if (speech) {
        const w = c.lastSpeechMs + caps.speechIntervalSec * 1000 - t;
        if (w > 0) return `too soon to speak again: wait ${String(Math.ceil(w / 1000))} s between says and emotes`;
      }
      return null;
    },
    async affords(costUgnot) {
      const c = await load();
      const spent = BigInt(c.spentUgnot);
      if (spent + costUgnot > caps.dailySpendUgnot) {
        return `this command would cost ${costUgnot.toString()} ugnot; with the ${spent.toString()} ugnot spent today that passes the day's cap of ${caps.dailySpendUgnot.toString()} ugnot (${gnot(caps.dailySpendUgnot)} GNOT); it resets at 00:00 UTC`;
      }
      return null;
    },
    async sent(speech, spentUgnot) {
      const c = await load();
      const t = now();
      await save({
        ...c,
        commands: c.commands + 1,
        spentUgnot: (BigInt(c.spentUgnot) + spentUgnot).toString(),
        lastSentMs: t,
        lastSpeechMs: speech ? t : c.lastSpeechMs,
        failures: 0,
      });
    },
    async failed(feeUgnot = 0n) {
      const c = await load();
      await save({ ...c, failures: c.failures + 1, spentUgnot: (BigInt(c.spentUgnot) + feeUgnot).toString(), lastSentMs: now() });
    },
    async resetFailures() {
      const c = await load();
      await save({ ...c, failures: 0 });
    },
    async counters() {
      return load();
    },
    async journal(entry) {
      if (dir === null) return;
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await appendFile(join(dir, "journal.jsonl"), `${JSON.stringify({ at: new Date(now()).toISOString(), ...entry })}\n`, { mode: 0o600 });
    },
  };
}
