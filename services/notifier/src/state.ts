// What the notifier remembers between runs, in one JSON file written
// atomically (a temp file, then rename):
//
//   cursor     the last height fully handled; a restart resumes after it
//   delivered  the last deliveries made ("<event id>|<sink>"), so an event
//              read twice (a crash before the cursor moved) is not sent twice
//   visits     "<room>|<name>" pairs seen entering, for first-visit pings
//   pending    deliveries that failed, retried with backoff, then dropped
//
// The file belongs to one world on one chain: a state written for another
// is refused rather than silently reused.

import { readFile, rename, writeFile } from "node:fs/promises";
import type { Notice } from "./notice.ts";

export interface Pending {
  readonly key: string;
  readonly sink: string;
  readonly notice: Notice;
  attempts: number;
  /** epoch ms of the next try */
  next: number;
}

interface StateFile {
  readonly version: 1;
  readonly chainId: string;
  readonly world: string;
  readonly cursor: number;
  readonly delivered: readonly string[];
  readonly visits: readonly string[];
  readonly pending: readonly Pending[];
}

/** A set that forgets its oldest entries past a size. */
export class Ring {
  private readonly set = new Set<string>();
  private readonly cap: number;
  constructor(cap: number, items: readonly string[] = []) {
    this.cap = cap;
    for (const i of items) this.add(i);
  }
  has(k: string): boolean {
    return this.set.has(k);
  }
  add(k: string): void {
    if (this.set.has(k)) return;
    this.set.add(k);
    while (this.set.size > this.cap) {
      const oldest = this.set.values().next();
      if (oldest.done === true) break;
      this.set.delete(oldest.value);
    }
  }
  values(): string[] {
    return [...this.set];
  }
  get size(): number {
    return this.set.size;
  }
}

export const MAX_DELIVERED = 20_000;
export const MAX_VISITS = 100_000;
export const MAX_PENDING = 1_000;

export class State {
  readonly file: string;
  readonly chainId: string;
  readonly world: string;
  /** 0: nothing handled yet */
  cursor: number;
  readonly delivered: Ring;
  readonly visits: Ring;
  pending: Pending[];

  private constructor(file: string, chainId: string, world: string, f: StateFile | null) {
    this.file = file;
    this.chainId = chainId;
    this.world = world;
    this.cursor = f?.cursor ?? 0;
    this.delivered = new Ring(MAX_DELIVERED, f?.delivered ?? []);
    this.visits = new Ring(MAX_VISITS, f?.visits ?? []);
    this.pending = [...(f?.pending ?? [])];
  }

  /** Load the state file, or start empty if there is none. */
  static async open(file: string, chainId: string, world: string): Promise<State> {
    let text: string | null = null;
    try {
      text = await readFile(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (text === null) return new State(file, chainId, world, null);
    const f = JSON.parse(text) as Omit<StateFile, "version"> & { version: unknown };
    if (f.version !== 1) throw new Error(`state ${file}: unknown version`);
    if (f.chainId !== chainId || f.world !== world) {
      throw new Error(`state ${file} belongs to ${f.world} on ${f.chainId}, not ${world} on ${chainId}: use another state file`);
    }
    return new State(file, chainId, world, { ...f, version: 1 });
  }

  get fresh(): boolean {
    return this.cursor === 0;
  }

  async save(): Promise<void> {
    const f: StateFile = {
      version: 1,
      chainId: this.chainId,
      world: this.world,
      cursor: this.cursor,
      delivered: this.delivered.values(),
      visits: this.visits.values(),
      pending: this.pending.slice(-MAX_PENDING),
    };
    const tmp = `${this.file}.${String(process.pid)}.tmp`;
    await writeFile(tmp, `${JSON.stringify(f)}\n`);
    await rename(tmp, this.file);
  }
}
