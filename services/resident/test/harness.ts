// A fake world and a fake sender for running the whole loop on a clock the
// tests move: reads come from rooms held in memory, and every command the
// loop sends is recorded with when it was sent and what its spend ceiling was.

import { scriptedBrain, stockPhrases } from "../src/brain/scripted.ts";
import { personaOf, type Brain } from "../src/brain/types.ts";
import { WarrenTxError } from "@warren/session-signer";

import { OverBudget, notePaidFee, type Budget, type Receipt, type Sender } from "../src/chain/sender.ts";
import { parsePlayer, parseRoom, type LogEntry, type PlayerView, type RoomView, type WorldReader } from "../src/chain/world.ts";
import { DEFAULT_LIMITS, type RunLimits } from "../src/config.ts";
import type { LoopDeps } from "../src/loop.ts";
import { memoryStore } from "../src/store.ts";
import { MASTER, SESSION_KEY, WORLD, playerJson, roomJson, session } from "./helpers.ts";

export const START = Date.parse("2026-12-13T12:00:00.000Z");
export const HEIGHT = 1000;

function view<T>(v: T | null): T {
  if (v === null) throw new Error("fixture did not parse");
  return v;
}

/** A world of three rooms (commons, library, threshold); the resident moves when it goes through an exit. */
export class FakeWorld implements WorldReader {
  me: PlayerView = view(parsePlayer(playerJson()));
  rooms: Record<string, RoomView> = {
    commons: view(parseRoom(roomJson({ here: [{ name: "wick", agent: true }, { name: "ada", agent: false }] }))),
    library: view(parseRoom(roomJson({
      path: "gno.land/r/nym-warren001/rooms/library/v1", slug: "library", title: "The Lamplit Library", blurb: "Shelves to the ceiling.",
      verbs: ["read"], exits: [{ dir: "west", to: "gno.land/r/nym-warren001/rooms/commons/v1", slug: "commons" }], here: [{ name: "wick", agent: true }],
    }))),
  };
  others: Record<string, PlayerView> = {};
  successor = "";
  height = HEIGHT;
  roomReads = 0;
  failRoomReads = false;

  qeval(): Promise<string> {
    return Promise.reject(new Error("not used"));
  }
  world() {
    return Promise.resolve({ path: WORLD, spawn: "", successor: this.successor, rooms: 2, players: 2, height: this.height });
  }
  player(who: string) {
    if (who === MASTER || who === this.me.name) return Promise.resolve(this.me);
    return Promise.resolve(this.others[who] ?? null);
  }
  room(ref: string) {
    this.roomReads++;
    if (this.failRoomReads) return Promise.reject(new Error("node unreachable"));
    return Promise.resolve(this.rooms[ref] ?? null);
  }
  say(slug: string, e: Partial<LogEntry> & { name: string; text: string }): void {
    const r = this.rooms[slug];
    if (!r) throw new Error(slug);
    const line: LogEntry = { h: this.height, kind: "say", agent: false, by: "", ...e };
    this.rooms[slug] = { ...r, log: [...r.log, line].slice(-16) };
  }
  /** A player who joined `ago` blocks before now, standing in a room. */
  arrive(slug: string, name: string, ago = 10): void {
    this.others[name] = { ...this.me, name, address: "g1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", joined: this.height - ago, resident: null, slug };
    const r = this.rooms[slug];
    if (r && !r.here.some((p) => p.name === name)) this.rooms[slug] = { ...r, here: [...r.here, { name, agent: false }] };
  }
}

export interface Sent {
  readonly at: number;
  readonly command: string;
  readonly ceiling: bigint | undefined;
  readonly cost: bigint;
}

export class FakeSender implements Sender {
  readonly sessionAddress = SESSION_KEY.address;
  readonly master = MASTER;
  sent: Sent[] = [];
  budgetCalls = 0;
  feeUgnot = 7_000n;
  depositUgnot = 0n;
  expiresAt = 4_000_000_000;
  budgetError: (n: number) => Error | null = () => null;
  actError: (n: number) => Error | null = () => null;
  /** What the world does with a say (it speaks in the room as the resident). */
  echoSays = false;

  private readonly world: FakeWorld;
  private readonly clock: { now: number };

  constructor(world: FakeWorld, clock: { now: number }) {
    this.world = world;
    this.clock = clock;
  }

  budget(): Promise<Budget> {
    this.budgetCalls++;
    const e = this.budgetError(this.budgetCalls);
    if (e) return Promise.reject(e);
    return Promise.resolve({ session: session({ expiresAt: this.expiresAt }), left: 2_000_000n, now: Math.floor(this.clock.now / 1000), height: this.world.height });
  }
  simulate(): never {
    throw new Error("not used");
  }
  probe(): never {
    throw new Error("not used");
  }
  act(command: string, opts: { maxSpendUgnot?: bigint } = {}): Promise<Receipt> {
    const cost = this.feeUgnot + this.depositUgnot;
    // As the real sender: over the ceiling nothing is signed.
    if (opts.maxSpendUgnot !== undefined && (this.feeUgnot >= opts.maxSpendUgnot || cost > opts.maxSpendUgnot)) {
      return Promise.reject(new OverBudget(cost, opts.maxSpendUgnot));
    }
    const e = this.actError(this.sent.length + 1);
    this.sent.push({ at: this.clock.now, command, ceiling: opts.maxSpendUgnot, cost });
    if (e) {
      // As the real sender: a transaction that landed and failed paid its fee.
      if (e instanceof WarrenTxError && e.hash !== null) notePaidFee(e, this.feeUgnot);
      return Promise.reject(e);
    }
    let reply = `You ${command}.`;
    const go = /^go (\w+)$/u.exec(command);
    if (go) {
      const room = this.world.rooms[this.world.me.slug];
      const exit = room?.exits.find((x) => x.dir === go[1]);
      if (exit && this.world.rooms[exit.slug]) {
        this.world.me = { ...this.world.me, slug: exit.slug, room: exit.path };
        reply = `== ${this.world.rooms[exit.slug]?.title ?? ""} ==`;
      } else {
        reply = "You can't go that way.";
      }
    }
    const say = /^(say|emote) (.*)$/u.exec(command);
    if (say && this.echoSays) this.world.say(this.world.me.slug, { name: "wick", text: say[2] ?? "", agent: true, kind: say[1] as "say" | "emote" });
    return Promise.resolve({
      command, reply, hash: `hash${String(this.sent.length)}`, height: this.world.height, gasSimulated: 7_000_000n, gasWanted: 8_400_000n,
      gasUsed: 7_000_000n, feeUgnot: this.feeUgnot, depositUgnot: this.depositUgnot,
    });
  }
}

export function harness(o: { limits?: Partial<RunLimits>; brain?: Brain; start?: number; pin?: string } = {}) {
  const clock = { now: o.start ?? START };
  const world = new FakeWorld();
  const sender = new FakeSender(world, clock);
  const store = memoryStore();
  const lines: string[] = [];
  const limits: RunLimits = { ...DEFAULT_LIMITS, minIntervalSec: 30, maxIntervalSec: 60, pollSec: 15, wanderAfterSec: 600, ...o.limits };
  const persona = personaOf("wick");
  const deps = (more: Partial<LoopDeps> = {}): LoopDeps => ({
    sender, reader: world, brain: o.brain ?? scriptedBrain(persona), store, limits, name: "wick",
    now: () => clock.now,
    sleep: (ms) => {
      clock.now += ms;
      return Promise.resolve();
    },
    rng: () => 0,
    log: (l) => lines.push(l),
    ownPhrases: stockPhrases(persona),
    ...(o.pin !== undefined ? { pin: o.pin } : {}),
    ...more,
  });
  return { clock, world, sender, store, lines, deps, limits };
}

export const kinds = (entries: readonly Record<string, unknown>[], kind: string) => entries.filter((e) => e["kind"] === kind);

/** A brain that always proposes the same thing, declared as a model. */
export function fixedBrain(command: string, model = "test-model"): Brain {
  return { name: model, kind: "claude", declaration: { kind: "llm", model }, decide: () => Promise.resolve({ command, note: "", source: model, why: "" }) };
}
