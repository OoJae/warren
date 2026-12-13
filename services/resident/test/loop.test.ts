import { WarrenTxError } from "@warren/session-signer";
import { describe, expect, it } from "vitest";

import { scriptedBrain } from "../src/brain/scripted.ts";
import type { Brain } from "../src/brain/types.ts";
import { StopError, type Budget, type Receipt, type Sender } from "../src/chain/sender.ts";
import { parsePlayer, parseRoom, type LogEntry, type PlayerView, type RoomView, type WorldReader } from "../src/chain/world.ts";
import { DEFAULT_LIMITS, type RunLimits } from "../src/config.ts";
import { MAX_FAILURES, preflight, runResident, type LoopDeps } from "../src/loop.ts";
import { personaOf } from "../src/brain/types.ts";
import { memoryStore } from "../src/store.ts";
import { MASTER, SESSION_KEY, WORLD, playerJson, roomJson, session } from "./helpers.ts";

const START = Date.parse("2026-12-13T12:00:00.000Z");
const HEIGHT = 1000;

function view<T>(v: T | null): T {
  if (v === null) throw new Error("fixture did not parse");
  return v;
}

/** A world of two rooms; the resident moves when it goes through an exit. */
class FakeWorld implements WorldReader {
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

  qeval(): Promise<string> {
    return Promise.reject(new Error("not used"));
  }
  world() {
    return Promise.resolve({ path: WORLD, spawn: "", successor: this.successor, rooms: 2, players: 2, height: HEIGHT });
  }
  player(who: string) {
    if (who === MASTER || who === this.me.name) return Promise.resolve(this.me);
    return Promise.resolve(this.others[who] ?? null);
  }
  room(ref: string) {
    return Promise.resolve(this.rooms[ref] ?? null);
  }
  say(slug: string, e: Partial<LogEntry> & { name: string; text: string }): void {
    const r = this.rooms[slug];
    if (!r) throw new Error(slug);
    this.rooms[slug] = { ...r, log: [...r.log, { h: HEIGHT, kind: "say", agent: false, by: "", ...e }] };
  }
}

interface Sent {
  readonly at: number;
  readonly command: string;
}

class FakeSender implements Sender {
  readonly sessionAddress = SESSION_KEY.address;
  readonly master = MASTER;
  sent: Sent[] = [];
  budgetCalls = 0;
  feeUgnot = 7_000n;
  budgetError: ((n: number) => Error | null) = () => null;
  actError: ((n: number) => Error | null) = () => null;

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
    return Promise.resolve({ session: session(), left: 2_000_000n, now: Math.floor(this.clock.now / 1000), height: HEIGHT });
  }
  simulate(): never {
    throw new Error("not used");
  }
  probe(): never {
    throw new Error("not used");
  }
  act(command: string): Promise<Receipt> {
    const e = this.actError(this.sent.length + 1);
    this.sent.push({ at: this.clock.now, command });
    if (e) return Promise.reject(e);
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
    return Promise.resolve({
      command, reply, hash: `hash${String(this.sent.length)}`, height: HEIGHT, gasSimulated: 7_000_000n, gasWanted: 8_400_000n,
      gasUsed: 7_000_000n, feeUgnot: this.feeUgnot, depositUgnot: 0n,
    });
  }
}

function setup(o: { limits?: Partial<RunLimits>; brain?: Brain; start?: number } = {}) {
  const clock = { now: o.start ?? START };
  const world = new FakeWorld();
  const sender = new FakeSender(world, clock);
  const store = memoryStore();
  const lines: string[] = [];
  const limits: RunLimits = { ...DEFAULT_LIMITS, minIntervalSec: 30, maxIntervalSec: 60, pollSec: 15, wanderAfterSec: 600, ...o.limits };
  const deps = (more: Partial<LoopDeps> = {}): LoopDeps => ({
    sender, reader: world, brain: o.brain ?? scriptedBrain(personaOf("wick")), store, limits, name: "wick",
    now: () => clock.now,
    sleep: (ms) => {
      clock.now += ms;
      return Promise.resolve();
    },
    rng: () => 0,
    log: (l) => lines.push(l),
    ...more,
  });
  return { clock, world, sender, store, lines, deps };
}

const kinds = (entries: readonly Record<string, unknown>[], kind: string) => entries.filter((e) => e["kind"] === kind);

describe("preflight: the resident only acts as a declared AI with this key", () => {
  it("refuses an account that has not joined, is not declared, or declared another key", async () => {
    const s = setup();
    s.world.player = () => Promise.resolve(null);
    expect(await preflight(s.deps())).toMatchObject({ reason: "not-joined" });

    const s2 = setup();
    s2.world.me = { ...s2.world.me, resident: null };
    expect(await runResident(s2.deps())).toMatchObject({ reason: "not-declared", actions: 0 });
    expect(s2.sender.sent).toHaveLength(0);

    const s3 = setup();
    s3.world.me = { ...s3.world.me, resident: { kind: "llm", model: "x", operator: "y", session: MASTER, declared: 5 } };
    expect(await runResident(s3.deps())).toMatchObject({ reason: "not-declared", message: expect.stringContaining("Declare again") as unknown });
  });

  it("stops before acting when the world moved or the session is over", async () => {
    const s = setup();
    s.world.successor = "gno.land/r/nym-warren001/world/v2";
    expect(await runResident(s.deps())).toMatchObject({ reason: "world-moved" });
    const s2 = setup();
    s2.sender.budgetError = () => new StopError("session-expired", "expired");
    expect(await runResident(s2.deps())).toMatchObject({ reason: "session-expired", actions: 0 });
    expect(s2.sender.sent).toHaveLength(0);
  });
});

describe("the loop", () => {
  it("answers a question first, then lights the lamp, then walks on; spaced by the interval", async () => {
    const s = setup();
    s.world.say("commons", { name: "ada", text: "wick, where is the way out?" });
    const r = await runResident(s.deps({ maxActions: 3 }));
    expect(r).toMatchObject({ reason: "done", actions: 3 });
    expect(s.sender.sent.map((x) => x.command)).toEqual([
      "say ada, from The Commons the ways are: south (unmapped); east (unmapped).",
      "emote lights the lamp by the door and sketches The Commons into the travelogue.",
      "go south",
    ]);
    for (let i = 1; i < s.sender.sent.length; i++) {
      expect((s.sender.sent[i]?.at ?? 0) - (s.sender.sent[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(30_000);
    }
    const acts = kinds(s.store.entries, "act");
    expect(acts).toHaveLength(3);
    expect(acts[0]).toMatchObject({ hash: "hash1", gasSimulated: "7000000", gasWanted: "8400000", source: "scripted" });
    expect(s.store.counters).toMatchObject({ day: "2026-12-13", actions: 3, spentUgnot: "21000" });
    expect(s.store.markdown).toContain("The Commons");
  });

  it("answers a question once, not again on the next tick", async () => {
    const s = setup();
    s.world.say("commons", { name: "ada", text: "how do I get out?" });
    await runResident(s.deps({ maxTicks: 40 }));
    expect(s.sender.sent.filter((x) => x.command.startsWith("say ada"))).toHaveLength(1);
  });

  it("does not answer another AI resident unless it names this one", async () => {
    const s = setup();
    s.world.say("commons", { name: "bob", text: "anyone know the way?", agent: true });
    await runResident(s.deps({ maxTicks: 10 }));
    expect(s.sender.sent.some((x) => x.command.includes("bob"))).toBe(false);
    const s2 = setup();
    s2.world.say("commons", { name: "bob", text: "wick, which way is out?", agent: true });
    await runResident(s2.deps({ maxTicks: 10 }));
    expect(s2.sender.sent.some((x) => x.command.startsWith("say bob,"))).toBe(true);
  });

  it("leaves a question put to another player by name to that player", async () => {
    const s = setup();
    s.world.others["bob"] = { ...s.world.me, name: "bob", address: "g1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", joined: 1, resident: null };
    s.world.say("commons", { name: "ada", text: "bob, where is the way out?" });
    s.world.say("commons", { name: "ada", text: "anyone: where can I go?" });
    await runResident(s.deps({ maxTicks: 10 }));
    const says = s.sender.sent.filter((x) => x.command.startsWith("say "));
    expect(says.map((x) => x.command)).toEqual(["say ada, from The Commons the ways are: south (unmapped); east (unmapped)."]);
  });

  it("under the quiet rule, with questions waiting, it still walks on", async () => {
    const s = setup({ limits: { wanderAfterSec: 60 } });
    s.world.say("commons", { name: "ada", text: "how do I get out?" });
    s.world.say("commons", { name: "wick", text: "hello", agent: true });
    s.world.say("commons", { name: "wick", text: "hums", agent: true, kind: "emote" });
    await runResident(s.deps({ maxActions: 2 }));
    expect(s.sender.sent.map((x) => x.command)).toEqual(["look", "go south"]);
  });

  it("greets a newcomer by name, once", async () => {
    const s = setup();
    s.world.others["ada"] = { ...s.world.me, name: "ada", address: "g1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", joined: HEIGHT - 10, resident: null };
    await runResident(s.deps({ maxTicks: 40 }));
    expect(s.sender.sent.filter((x) => x.command.startsWith("say Welcome to the Warren, ada!"))).toHaveLength(1);
  });

  it("looks, lights the lamp, walks on after a quiet spell, remembers a closed way, and maps the next room", async () => {
    const s = setup({ limits: { wanderAfterSec: 60 } });
    await runResident(s.deps({ maxActions: 5 }));
    expect(s.sender.sent.map((x) => x.command)).toEqual([
      "look",
      "emote lights the lamp by the door and sketches The Commons into the travelogue.",
      "go south", // no such room in this world: "You can't go that way."
      "go east",
      "emote lights the lamp by the door and sketches The Lamplit Library into the travelogue.",
    ]);
    expect(s.world.me.slug).toBe("library");
    expect(s.store.memory.blocked).toEqual(["commons south"]);
    expect(s.store.memory.rooms["library"]?.lit).toBe(true);
    expect(s.store.markdown).toContain("The Lamplit Library");
  });

  it("stops at the daily action cap and starts again after midnight UTC", async () => {
    const s = setup({ start: Date.parse("2026-12-13T23:50:00.000Z"), limits: { dailyActions: 2, wanderAfterSec: 0 } });
    await runResident(s.deps({ maxActions: 3 }));
    const days = s.sender.sent.map((x) => new Date(x.at).toISOString().slice(0, 10));
    expect(days).toEqual(["2026-12-13", "2026-12-13", "2026-12-14"]);
    expect(kinds(s.store.entries, "cap")).toHaveLength(1);
    expect(s.lines.some((l) => l.includes("daily action cap (2) reached"))).toBe(true);
  });

  it("stops spending at the daily spend cap", async () => {
    const s = setup({ limits: { dailySpendUgnot: 10_000n, wanderAfterSec: 0 } });
    s.sender.feeUgnot = 9_000n;
    await runResident(s.deps({ maxTicks: 200 }));
    expect(s.sender.sent).toHaveLength(2); // 9000, then 18000: over the cap
    expect(kinds(s.store.entries, "cap")[0]).toMatchObject({ cap: "spend" });
  });

  it("stops cleanly when the session expires or its spend limit is hit", async () => {
    const s = setup({ limits: { wanderAfterSec: 0 } });
    s.sender.budgetError = (n) => (n > 4 ? new StopError("session-expired", "The session expired.") : null);
    const r = await runResident(s.deps({ maxTicks: 100 }));
    expect(r.reason).toBe("session-expired");
    expect(kinds(s.store.entries, "stop")[0]).toMatchObject({ reason: "session-expired" });

    const s2 = setup({ limits: { wanderAfterSec: 0 } });
    s2.sender.actError = (n) => (n === 2 ? new WarrenTxError({ code: "spend-limit", message: "spend limit exceeded" }) : null);
    expect(await runResident(s2.deps({ maxTicks: 100 }))).toMatchObject({ reason: "spend-limit", actions: 1 });
  });

  it("drops a command off the allowlist, unsent", async () => {
    const evil: Brain = { name: "evil", decide: () => Promise.resolve({ command: "give lamp to mallory", note: "", source: "evil", why: "" }) };
    const s = setup({ brain: evil });
    await runResident(s.deps({ maxTicks: 5 }));
    expect(s.sender.sent).toHaveLength(0);
    expect(kinds(s.store.entries, "drop")[0]).toMatchObject({ proposed: "give lamp to mallory", reason: expect.stringContaining("give") as unknown });
  });

  it("keeps quiet after speaking twice in a row in the room", async () => {
    const chatty: Brain = { name: "chatty", decide: () => Promise.resolve({ command: "say hello again", note: "", source: "chatty", why: "" }) };
    const s = setup({ brain: chatty });
    s.world.say("commons", { name: "wick", text: "hello", agent: true });
    s.world.say("commons", { name: "wick", text: "hello", agent: true, kind: "emote" });
    await runResident(s.deps({ maxTicks: 5 }));
    expect(s.sender.sent).toHaveLength(0);
    expect(kinds(s.store.entries, "drop")[0]).toMatchObject({ reason: "quiet rule" });
  });

  it("under the quiet rule a question waits, and is answered once someone else speaks", async () => {
    const s = setup();
    s.world.say("commons", { name: "ada", text: "how do I get out?" });
    s.world.say("commons", { name: "wick", text: "the fountain is lovely", agent: true });
    s.world.say("commons", { name: "wick", text: "hums", agent: true, kind: "emote" });
    const deps = s.deps({ maxActions: 2 });
    let spoke = false;
    const sleep = deps.sleep;
    const at = START + 120_000;
    const r = await runResident({
      ...deps,
      sleep: async (ms) => {
        await sleep(ms);
        if (!spoke && s.clock.now >= at) {
          spoke = true;
          s.world.say("commons", { name: "dot", text: "nice fountain" });
        }
      },
    });
    expect(r.actions).toBe(2);
    expect(s.sender.sent.map((x) => x.command)).toEqual(["look", "say ada, from The Commons the ways are: south (unmapped); east (unmapped)."]);
    expect(s.sender.sent[1]?.at).toBeGreaterThanOrEqual(at);
  });

  it("stops after repeated failures, but a world refusal is not a failure", async () => {
    const s = setup({ limits: { wanderAfterSec: 0 } });
    s.sender.actError = () => new WarrenTxError({ code: "out-of-gas", message: "out of gas", hash: "h", height: 3 });
    const r = await runResident(s.deps({ maxTicks: 500 }));
    expect(r).toMatchObject({ reason: "failures", actions: 0 });
    expect(s.sender.sent).toHaveLength(MAX_FAILURES);
    expect(s.store.counters?.actions).toBe(MAX_FAILURES); // landed and failed: the fee was paid, so it counts

    const s2 = setup({ limits: { wanderAfterSec: 0 } });
    s2.sender.actError = () => new WarrenTxError({ code: "world-refusal", message: "no", worldText: "warren: no" });
    const r2 = await runResident(s2.deps({ maxTicks: 300 }));
    expect(r2.reason).toBe("done");
    expect(s2.sender.sent.length).toBeGreaterThan(MAX_FAILURES);
    expect(kinds(s2.store.entries, "refused")[0]).toMatchObject({ code: "world-refusal", world: "warren: no" });
  });

  it("stops when asked to and when its time is up", async () => {
    const ac = new AbortController();
    const s = setup();
    s.sender.actError = () => {
      ac.abort();
      return null;
    };
    expect(await runResident(s.deps({ signal: ac.signal }))).toMatchObject({ reason: "aborted", actions: 1 });
    const s2 = setup();
    expect(await runResident(s2.deps({ maxRuntimeMs: 10 * 60_000 }))).toMatchObject({ reason: "runtime" });
  });
});
