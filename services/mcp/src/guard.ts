// The server's own limits on top of the session's limits on chain: commands
// and spend per UTC day, a pause between commands and a longer one between
// says, and a stop after repeated failures. Counters live in a file next to
// the state file so that a restart does not reset a day. Every command, sent
// or refused, is written to journal.jsonl (no keys, no secrets).

import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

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
  /** After a command was sent and landed. */
  sent(speech: boolean, spentUgnot: bigint): Promise<void>;
  /** After a signed command was refused by the chain. */
  failed(): Promise<void>;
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
        return `${String(c.failures)} commands in a row were refused after signing; this server has stopped sending. Its operator can restart it after looking at journal.jsonl.`;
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
    async failed() {
      const c = await load();
      await save({ ...c, failures: c.failures + 1, lastSentMs: now() });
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
