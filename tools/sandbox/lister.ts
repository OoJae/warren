// Lists new rooms on the sandbox, so that a builder sees their room in the
// world at once. On Onyx and mainnet a room with code waits, unlisted, until
// the stewards have read it; here the sandbox's admin, the council's only
// steward, proposes "list" for every unlisted room whose deployed code the
// Workshop's room lint passes without an error. Nobody reads the code. A
// room the lint refuses stays unlisted, and the sandbox's page says why.
// At most listsPerOwner rooms of one owner are listed between two resets.

import { type Gnokey, STEWARDS, type Serial, qeval } from "./chain.ts";
import type { LintResult, RoomLint } from "./weblint.ts";
import { Tally } from "./ratelimit.ts";

export interface RoomRow {
  readonly slug: string;
  readonly path: string;
  readonly title: string;
  readonly owner: string;
  readonly listed: boolean;
}

export interface Decision {
  readonly slug: string;
  readonly owner: string;
  readonly state: "listed" | "refused" | "failed" | "over-limit";
  readonly reason: string;
  readonly at: number;
  readonly tries: number;
}

export interface ListerOptions {
  readonly rpc: string;
  readonly gnokey: Gnokey;
  readonly adminKey: string;
  /** the admin key's transactions, in order */
  readonly serial: Serial;
  readonly lint: RoomLint;
  readonly listsPerOwner: number;
  readonly log: (line: string) => void;
}

/** Every room of the world, page by page (RoomsJSON). */
export async function allRooms(rpc: string): Promise<RoomRow[]> {
  const w = JSON.parse(await qeval(rpc, "WorldJSON()")) as { rooms: number };
  const out: RoomRow[] = [];
  for (let page = 1; page <= Math.ceil(w.rooms / 100); page++) {
    out.push(...(JSON.parse(await qeval(rpc, `RoomsJSON(${String(page)})`)) as RoomRow[]));
  }
  return out;
}

export const LIST_REASON = "Sandbox: listed automatically because the Workshop's room lint found no errors in its deployed code. Nobody read it. Sandbox only.";

export class Lister {
  private readonly o: ListerOptions;
  readonly decisions = new Map<string, Decision>();
  private readonly perOwner = new Tally();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private lastCount = -1;
  private lastFull = 0;
  /** rooms seen in the last pass */
  rooms: RoomRow[] = [];

  constructor(o: ListerOptions) {
    this.o = o;
  }

  /** Forget everything: the chain was reset. */
  clear(): void {
    this.decisions.clear();
    this.perOwner.clear();
    this.rooms = [];
    this.lastCount = -1;
  }

  /** Lints one room and lists it if the lint passes; returns what was decided. */
  async consider(r: RoomRow, countForOwner = true): Promise<Decision> {
    const prev = this.decisions.get(r.path);
    const tries = (prev?.tries ?? 0) + 1;
    const decide = (state: Decision["state"], reason: string): Decision => {
      const d: Decision = { slug: r.slug, owner: r.owner, state, reason, at: Date.now(), tries };
      this.decisions.set(r.path, d);
      this.o.log(`lister: ${r.slug} (${r.path}): ${state}${reason ? `: ${reason}` : ""}`);
      return d;
    };
    if (countForOwner && this.perOwner.get(r.owner) >= this.o.listsPerOwner) {
      return decide("over-limit", `this owner already has ${String(this.o.listsPerOwner)} rooms listed today`);
    }
    let lint: LintResult | null;
    try {
      lint = await this.o.lint(this.o.rpc, r.path, r.owner);
    } catch (e) {
      return decide("failed", `the lint could not read the room: ${String(e).slice(0, 200)}`);
    }
    if (lint === null) return decide("failed", "the node has no files at the room's path yet");
    if (lint.errors > 0) return decide("refused", lint.problems.slice(0, 3).join("; "));
    const tx = await this.o.serial.run(() => this.o.gnokey.call(this.o.adminKey, STEWARDS, "Propose", ["list", r.slug, LIST_REASON], { gas: 40_000_000 }));
    if (!tx.ok) return decide("failed", `Propose(list) failed: ${tx.out.split("\n").filter((l) => l.trim() !== "").slice(0, 3).join(" ").slice(0, 300)}`);
    if (countForOwner) this.perOwner.add(r.owner);
    // the page and /health read this list; it is read again from the chain only when the room count changes
    this.rooms = this.rooms.map((x) => (x.path === r.path ? { ...x, listed: true } : x));
    return decide("listed", `at block ${String(tx.height)}`);
  }

  /** One pass: read the directory if it changed (or each minute), consider every new unlisted room. */
  async pass(): Promise<void> {
    const w = JSON.parse(await qeval(this.o.rpc, "WorldJSON()")) as { rooms: number };
    if (w.rooms === this.lastCount && Date.now() - this.lastFull < 60_000) return;
    this.rooms = await allRooms(this.o.rpc);
    this.lastCount = w.rooms;
    this.lastFull = Date.now();
    for (const r of this.rooms) {
      if (r.listed) continue;
      const d = this.decisions.get(r.path);
      if (d !== undefined && (d.state !== "failed" || d.tries >= 3)) continue;
      await this.consider(r);
    }
  }

  start(everyMs = 5_000): void {
    if (this.timer !== null) return;
    const tick = (): void => {
      this.running = this.pass().catch((e: unknown) => { this.o.log(`lister: ${String(e).slice(0, 300)}`); }).finally(() => {
        this.running = null;
        if (this.timer !== null) this.timer = setTimeout(tick, everyMs);
      });
    };
    this.timer = setTimeout(tick, 0);
  }

  async stop(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    await this.running;
  }
}
