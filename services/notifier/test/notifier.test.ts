// From recorded world traffic to pings: who is told what, exactly once, across
// restarts and failing sinks.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RoomBook, WORLD_PATH, worldEvents, type Batch, type Tx } from "@warren/feed";
import type { Subscription } from "../src/config.ts";
import { Matcher, type Notice } from "../src/notice.ts";
import { MAX_ATTEMPTS, Notifier } from "../src/notifier.ts";
import { HttpError, plainLine, type Sink } from "../src/sinks.ts";
import { Ring, State } from "../src/state.ts";

const recorded = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "feed", "test", "fixtures", "gnodev-world.json"), "utf8")) as { txs: Tx[] };
const TEST1 = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const GNOWEB = "http://127.0.0.1:8888/";
const LIBRARY = "gno.land/r/nym-warren001/rooms/library/v1";
const H199 = recorded.txs.find((t) => t.height === 199)?.hash ?? "";
const all: Batch = { from: 1, to: 222, txs: recorded.txs, caughtUp: true };
const upTo = (h: number): Batch => ({ from: 1, to: h, txs: recorded.txs.filter((t) => t.height <= h), caughtUp: false });
const at = (h: number): Batch => ({ from: h, to: h, txs: recorded.txs.filter((t) => t.height === h), caughtUp: false });

const sub = (s: Partial<Subscription> & Pick<Subscription, "name" | "events" | "sinks">): Subscription => ({
  rooms: [],
  owners: [],
  firstVisitOnly: true,
  includeOwn: false,
  ...s,
});
const SUBS: Subscription[] = [
  sub({ name: "library", rooms: ["library"], events: ["Solved", "Enter", "Tip", "Say"], sinks: ["chat"] }),
  sub({ name: "mine", owners: [TEST1], events: ["Solved", "Tip", "Flag", "Dig"], sinks: ["chat", "hook"] }),
  sub({ name: "news", events: ["Register", "Listed"], sinks: ["hook"] }),
];

interface Got {
  sink: string;
  n: Notice;
}
function recorder(names: readonly string[]): { sinks: Sink[]; got: Got[] } {
  const got: Got[] = [];
  return {
    got,
    sinks: names.map((name) => ({
      name,
      send: (n: Notice) => {
        got.push({ sink: name, n });
        return Promise.resolve();
      },
    })),
  };
}
const line = (g: Got): string => `${g.sink} h${String(g.n.height)} ${g.n.type} ${g.n.headline}: ${plainLine(g.n.parts)}`;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "warren-notifier-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The room directory as a restarted notifier reads it from the world (RoomsJSON): here, from the recorded registrations. */
function directory(): RoomBook {
  const b = new RoomBook(WORLD_PATH);
  for (const tx of recorded.txs) for (const e of worldEvents(tx, WORLD_PATH)) b.apply(e);
  return b;
}

async function run(state: State, sinks: Sink[], batch: Batch, o: { now?: () => number; log?: (s: string) => void; subs?: Subscription[]; book?: RoomBook } = {}): Promise<Notifier> {
  const matcher = new Matcher(o.subs ?? SUBS, o.book ?? new RoomBook(WORLD_PATH), state.visits, GNOWEB);
  const n = new Notifier(state, sinks, matcher, { world: WORLD_PATH, ...(o.now ? { now: o.now } : {}), log: o.log ?? (() => undefined) });
  await n.handle(batch);
  return n;
}

describe("matching", () => {
  it("tells the owner someone escaped, and routes each event to each sink once", async () => {
    const { sinks, got } = recorder(["chat", "hook"]);
    await run(await State.open(join(dir, "s.json"), "dev", WORLD_PATH), sinks, all);
    const lines = got.map(line);
    // the headline ping: in the library, from the room's subscription (chat) and the owner's (hook, chat
    // already taken); in the owner's other rooms, from the owner's alone
    expect(lines.filter((l) => l.includes(" Solved "))).toEqual([
      "chat h118 Solved Someone escaped your room: dot solved library.",
      "hook h118 Solved Someone escaped your room: dot solved library.",
      "chat h143 Solved Someone escaped your room: ada solved library.",
      "hook h143 Solved Someone escaped your room: ada solved library.",
      "chat h151 Solved Someone escaped your room: ada solved tinker.",
      "hook h151 Solved Someone escaped your room: ada solved tinker.",
      "chat h161 Solved Someone escaped your room: ada solved observatory.",
      "hook h161 Solved Someone escaped your room: ada solved observatory.",
      "chat h199 Solved Someone escaped your room: cyrus solved library.",
      "hook h199 Solved Someone escaped your room: cyrus solved library.",
    ]);
    const solved = got.find((g) => g.n.height === 199 && g.n.type === "Solved");
    expect(solved?.n.url).toBe("http://127.0.0.1:8888/r/nym-warren001/world/v1:room/library");
    expect(solved?.n.room).toEqual({ path: LIBRARY, slug: "library", owner: TEST1 });
    expect(solved?.n.tx).toBe(H199);
    expect(solved?.n.id).toBe(`${H199}#1`); // the Grant before it is event 0

    // the owner's own tip reaches the room's subscription, not the owner's; another player's reaches both
    expect(lines.filter((l) => l.includes(" Tip "))).toEqual([
      `chat h201 Tip A tip: library got a tip of 2 GNOT from ${TEST1}.`,
      "chat h203 Tip A tip: library got a tip of 1 GNOT from g1y20pqnxaajcx3t6r4eucmhcw8fnr7pvps0eydq.",
      "hook h203 Tip A tip: library got a tip of 1 GNOT from g1y20pqnxaajcx3t6r4eucmhcw8fnr7pvps0eydq.",
    ]);
    // first visits only: ada's second walk into the library (h155) is not news
    expect(lines.filter((l) => l.includes(" Enter "))).toEqual([
      "chat h116 Enter New visitor: dot walked into library from threshold.",
      "chat h141 Enter New visitor: ada walked into library from threshold.",
      "chat h195 Enter New visitor: cyrus walked into library from threshold.",
    ]);
    // a flag on a room the owner holds; the owner's own digs are not news to the owner
    expect(lines.filter((l) => l.includes(" Flag "))).toEqual([
      "chat h221 Flag A room was flagged: ada flagged hog for the stewards.",
      "hook h221 Flag A room was flagged: ada flagged hog for the stewards.",
    ]);
    expect(lines.some((l) => l.includes(" Dig "))).toBe(false);
    // world news goes to the hook alone
    const news = got.filter((g) => g.n.type === "Register" || g.n.type === "Listed");
    expect(new Set(news.map((g) => g.sink))).toEqual(new Set(["hook"]));
    expect(news.filter((g) => g.n.type === "Register").map((g) => g.n.room?.slug)).toEqual([
      "commons", "library", "tinker", "observatory", "portalhall", "lab", "hog", "crash", "liar",
    ]);
    expect(lines).toContain("hook h85 Listed A room was unlisted: crash was unlisted: nobody can walk in.");
  });

  it("tells an owner about their own doings when asked to, and every visit when asked to", async () => {
    const { sinks, got } = recorder(["chat"]);
    const subs = [
      sub({ name: "mine", owners: [TEST1], events: ["Tip", "Dig"], sinks: ["chat"], includeOwn: true }),
      sub({ name: "every", rooms: [LIBRARY], events: ["Enter"], sinks: ["chat"], firstVisitOnly: false }),
    ];
    await run(await State.open(join(dir, "s.json"), "dev", WORLD_PATH), sinks, all, { subs });
    const lines = got.map(line);
    expect(lines.filter((l) => l.includes(" Tip ")).length).toBe(2);
    // a dig is about the room it leads into
    expect(lines.filter((l) => l.includes(" Dig ") && l.includes("into library"))).toEqual([
      `chat h43 Dig A new way in: ${TEST1} dug a way into library from threshold (east).`,
      `chat h49 Dig A new way in: ${TEST1} dug a way into library from observatory (down).`,
    ]);
    expect(lines.filter((l) => l.includes(" Enter "))).toEqual([
      "chat h116 Enter New visitor: dot walked into library from threshold.",
      "chat h141 Enter New visitor: ada walked into library from threshold.",
      "chat h155 Enter A visitor: ada walked into library from threshold.",
      "chat h195 Enter New visitor: cyrus walked into library from threshold.",
    ]);
  });
});

describe("cursor and dedupe", () => {
  it("persists the cursor and what was delivered, and sends nothing twice after a restart", async () => {
    const file = join(dir, "state.json");
    const first = recorder(["chat", "hook"]);
    const s1 = await State.open(file, "dev", WORLD_PATH);
    expect(s1.fresh).toBe(true);
    await run(s1, first.sinks, upTo(199));
    const sent = first.got.length;
    expect(sent).toBeGreaterThan(10);

    const saved = JSON.parse(await readFile(file, "utf8")) as { cursor: number; delivered: string[]; chainId: string; world: string };
    expect([saved.cursor, saved.chainId, saved.world, saved.delivered.length]).toEqual([199, "dev", WORLD_PATH, sent]);
    expect(saved.delivered).toEqual(expect.arrayContaining([`${H199}#1|chat`, `${H199}#1|hook`]));

    // restart: the same heights read again (a crash before the cursor moved) send nothing
    const again = recorder(["chat", "hook"]);
    const s2 = await State.open(file, "dev", WORLD_PATH);
    expect(s2.cursor).toBe(199);
    await run(s2, again.sinks, upTo(199), { book: directory() });
    expect(again.got).toEqual([]);
    // and the next heights send only what is new
    await run(s2, again.sinks, { from: 200, to: 222, txs: recorded.txs.filter((t) => t.height >= 200), caughtUp: true }, { book: directory() });
    expect(again.got.map(line)).toEqual([
      `chat h201 Tip A tip: library got a tip of 2 GNOT from ${TEST1}.`,
      "chat h203 Tip A tip: library got a tip of 1 GNOT from g1y20pqnxaajcx3t6r4eucmhcw8fnr7pvps0eydq.",
      "hook h203 Tip A tip: library got a tip of 1 GNOT from g1y20pqnxaajcx3t6r4eucmhcw8fnr7pvps0eydq.",
      "chat h221 Flag A room was flagged: ada flagged hog for the stewards.",
      "hook h221 Flag A room was flagged: ada flagged hog for the stewards.",
    ]);
    expect((await State.open(file, "dev", WORLD_PATH)).cursor).toBe(222);
  });

  it("remembers first visits across a restart", async () => {
    const file = join(dir, "state.json");
    const subs = [sub({ name: "visits", rooms: ["library"], events: ["Enter"], sinks: ["chat"] })];
    await run(await State.open(file, "dev", WORLD_PATH), recorder(["chat"]).sinks, upTo(150), { subs });
    const later = recorder(["chat"]);
    await run(await State.open(file, "dev", WORLD_PATH), later.sinks, { from: 151, to: 222, txs: recorded.txs.filter((t) => t.height > 150), caughtUp: true }, { subs, book: directory() });
    expect(later.got.map(line)).toEqual(["chat h195 Enter New visitor: cyrus walked into library from threshold."]);
  });

  it("refuses a state file written for another world or chain", async () => {
    const file = join(dir, "state.json");
    await run(await State.open(file, "dev", WORLD_PATH), recorder(["chat", "hook"]).sinks, at(199));
    await expect(State.open(file, "onyx-1", WORLD_PATH)).rejects.toThrow(/belongs to .* on dev/);
    await expect(State.open(file, "dev", "gno.land/r/other/world/v1")).rejects.toThrow(/use another state file/);
  });

  it("keeps a bounded memory", () => {
    const r = new Ring(3, ["a", "b", "c", "d"]);
    expect(r.values()).toEqual(["b", "c", "d"]);
    r.add("b");
    r.add("e");
    expect(r.values()).toEqual(["c", "d", "e"]);
    expect([r.has("a"), r.has("e"), r.size]).toEqual([false, true, 3]);
  });
});

describe("failing sinks", () => {
  it("keeps a failed delivery, honours retry_after, and delivers it once after a restart", async () => {
    const file = join(dir, "state.json");
    let calls = 0;
    const ok: Notice[] = [];
    const flaky: Sink = {
      name: "hook",
      send: (n) => {
        calls++;
        if (calls <= 2) return Promise.reject(new HttpError(429, "HTTP 429", 1500));
        ok.push(n);
        return Promise.resolve();
      },
    };
    const subs = [sub({ name: "s", rooms: ["library"], events: ["Solved"], sinks: ["hook"] })];
    let now = 1_000;
    const logs: string[] = [];
    const s1 = await State.open(file, "dev", WORLD_PATH);
    // the book learns the library from its Register; the Solved at 199 fails
    await run(s1, [flaky], { from: 1, to: 199, txs: recorded.txs.filter((t) => t.height <= 30 || t.height === 199), caughtUp: false }, { now: () => now, log: (s) => logs.push(s), subs });
    expect(calls).toBe(1);
    expect(s1.pending.map((p) => [p.sink, p.attempts, p.next, p.notice.height])).toEqual([["hook", 1, 2_500, 199]]);
    expect(logs[0]).toMatch(/hook: delivery of Solved at height 199 failed \(HTTP 429\); will retry/);
    expect(s1.cursor).toBe(199);

    // restart: the pending delivery comes back from the file
    const s2 = await State.open(file, "dev", WORLD_PATH);
    expect(s2.pending.length).toBe(1);
    const n2 = new Notifier(s2, [flaky], new Matcher(subs, new RoomBook(WORLD_PATH), s2.visits, GNOWEB), { world: WORLD_PATH, now: () => now, log: () => undefined });
    now = 2_000;
    await n2.retry();
    expect(calls).toBe(1); // not due yet
    now = 2_500;
    await n2.retry();
    expect(calls).toBe(2);
    expect(s2.pending[0]?.attempts).toBe(2);
    expect(s2.pending[0]?.next).toBe(2_500 + 10_000); // backoff beats the 1.5 s retry_after
    now = 12_500;
    await n2.retry();
    expect([calls, ok.length, s2.pending.length]).toEqual([3, 1, 0]);
    expect(ok[0]?.headline).toBe("Someone escaped your room");
    // a later read of the same height finds it delivered
    await n2.handle(at(199));
    expect([calls, ok.length]).toEqual([3, 1]);
  });

  it("gives up after MAX_ATTEMPTS and says so", async () => {
    let calls = 0;
    const dead: Sink = {
      name: "hook",
      send: () => {
        calls++;
        return Promise.reject(new Error("connect ECONNREFUSED"));
      },
    };
    let now = 0;
    const logs: string[] = [];
    const subs = [sub({ name: "s", events: ["Tip"], sinks: ["hook"] })];
    const s = await State.open(join(dir, "state.json"), "dev", WORLD_PATH);
    const n = await run(s, [dead], at(203), { now: () => now, log: (x) => logs.push(x), subs });
    for (let i = 0; i < 20 && s.pending.length > 0; i++) {
      now += 60 * 60_000;
      await n.retry();
    }
    expect(calls).toBe(MAX_ATTEMPTS);
    expect(s.pending).toEqual([]);
    expect(s.delivered.size).toBe(0);
    expect(logs.at(-1)).toBe(`hook: gave up on Tip at height 203 after ${String(MAX_ATTEMPTS)} attempts (connect ECONNREFUSED)`);
  });
});
