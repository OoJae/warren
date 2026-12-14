// Each run of the sandbox's chain, from one reset to the next, has a chain
// id of its own: SANDBOX_CHAIN_ID (the base) and the run's start in UTC,
// yymmdd-hhmm, as in warren-sandbox-261214-1300. A second run started in
// the same minute gets -2, a third -3, and so on.
//
// Why: a reset wipes the chain, so a key that is funded again after it can
// come back with the same account number and sequence. Under one chain id
// for every run, whatever that key signed before the wipe would be valid
// again and anyone could broadcast it from the old blocks. A transaction
// signs its chain id, so under a new id the old one fails its signature
// check.
//
// The ids already given out are kept in a file in the state directory,
// which survives resets, so that a sandbox restarted within the minute of
// its last start does not use that run's id again.

import { appendFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

/** What a chain id may be (and, so, what one is checked against before use). */
export const CHAIN_ID = /^[a-z0-9][a-z0-9-]{1,48}$/u;
/** -yymmdd-hhmm */
const STAMP_LEN = 12;
/** the highest -N for runs started within one minute */
export const MAX_SUFFIX = 99;
/** the longest base that still fits CHAIN_ID with a stamp and -99 */
export const MAX_BASE = 49 - STAMP_LEN - `-${String(MAX_SUFFIX)}`.length;

/** Why `base` cannot be a chain id's base, or null if it can. */
export function baseProblem(base: string): string | null {
  if (base.length > MAX_BASE) return `at most ${String(MAX_BASE)} characters (the run's start, yymmdd-hhmm, is added to it)`;
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(base)) return "lower-case letters, digits and -, starting and ending with a letter or a digit";
  if (base === "dev") return 'not "dev" (gnodev\'s own chain id)';
  return null;
}

const two = (n: number): string => String(n).padStart(2, "0");

/** yymmdd-hhmm of `t` in UTC. */
export function stamp(t: Date): string {
  return `${two(t.getUTCFullYear() % 100)}${two(t.getUTCMonth() + 1)}${two(t.getUTCDate())}-${two(t.getUTCHours())}${two(t.getUTCMinutes())}`;
}

/** The chain id of a run started at `now`: the first of base-stamp, base-stamp-2, ... that is not in `used`. */
export function runChainId(base: string, now: Date, used: ReadonlySet<string>): string {
  const problem = baseProblem(base);
  if (problem !== null) throw new Error(`chain id base ${base}: ${problem}`);
  const first = `${base}-${stamp(now)}`;
  for (let n = 1; n <= MAX_SUFFIX; n++) {
    const id = n === 1 ? first : `${first}-${String(n)}`;
    if (used.has(id)) continue;
    if (!CHAIN_ID.test(id) || id === "dev") throw new Error(`chain id ${id} is not a valid chain id`);
    return id;
  }
  throw new Error(`${String(MAX_SUFFIX)} chain ids already given out for ${first}; try again in a minute`);
}

/** Hands out run chain ids, keeping those given out in `file` (one a line). */
export class ChainIds {
  readonly base: string;
  readonly file: string;
  private readonly used: Set<string>;

  private constructor(base: string, file: string, used: Set<string>) {
    this.base = base;
    this.file = file;
    this.used = used;
  }

  /** Reads the ids given out before, if the file exists. */
  static async load(base: string, file: string): Promise<ChainIds> {
    let text = "";
    try {
      text = await readFile(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    return new ChainIds(base, file, new Set(text.split("\n").map((l) => l.trim()).filter((l) => l !== "")));
  }

  /**
   * A new id for a run started at `now`, written to the file before it is
   * returned. Synchronous (one short line a reset), so that the id is known
   * as soon as a reset starts: /health names it from then on at a start.
   */
  next(now: Date = new Date()): string {
    const id = runChainId(this.base, now, this.used);
    appendFileSync(this.file, `${id}\n`, { mode: 0o600 });
    this.used.add(id);
    return id;
  }
}
