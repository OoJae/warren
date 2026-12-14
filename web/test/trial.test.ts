// The ghost trial's replay (src/play/trial.ts) against a scripted world: what
// each command sends, what the guest carries from one command to the next,
// walking, gated doors, the cap, and every way it fails closed. The terminal's
// side (src/terminal/trial.ts) is at the end.

import { MsgCall } from "@gnolang/gno-js-client";
import { Tx } from "@gnolang/tm2-js-client";
import { type AdenaMessage, type ChainEvent, type Rpc, type Simulation, WarrenTxError, newSessionKey, toBase64 } from "@warren/session-signer";
import { describe, expect, it, vi } from "vitest";
import { GHOST_NUDGE, nudge } from "../src/command/ghost.ts";
import { parse } from "../src/command/grammar.ts";
import { LOCAL, type Network, trialAddressOf } from "../src/config/networks.ts";
import {
  TRIAL_FEE_UGNOT, TRIAL_GAS, TRIAL_MAX_COMMANDS, type TrialRoom, TrialUnavailable, createTrial, openTrial,
} from "../src/play/trial.ts";
import { TRIAL_LABEL, TRIAL_TAG, isNudge, trialState, wantsTrial } from "../src/terminal/trial.ts";
import { blockedLines, keptLine, limitLine, refusedLines, trialReceipt, trialRefusal } from "../src/terminal/trialRun.ts";

const W = "gno.land/r/nym-warren001/world/v1";
const P = (slug: string): string => `gno.land/r/nym-warren001/rooms/${slug}/v1`;
const TRIAL = newSessionKey();

// A small world: commons —south→ threshold —east→ library —up→ observatory,
// the ladder gated on a lens; past the observatory a roof (north) and a dome
// (west); and an unlisted vault.
const ROOMS: Partial<Record<string, TrialRoom & { title: string }>> = {
  [P("commons")]: { path: P("commons"), title: "The Commons", listed: true, exits: [{ dir: "south", to: W, slug: "threshold" }] },
  [W]: { path: W, title: "The Threshold", listed: true, exits: [{ dir: "north", to: P("commons"), slug: "commons" }, { dir: "east", to: P("library"), slug: "library" }] },
  [P("library")]: {
    path: P("library"), title: "The Lamplit Library", listed: true,
    exits: [{ dir: "west", to: W, slug: "threshold" }, { dir: "up", to: P("observatory"), slug: "observatory" }],
  },
  [P("observatory")]: {
    path: P("observatory"), title: "The Observatory", listed: true,
    exits: [{ dir: "down", to: P("library"), slug: "library" }, { dir: "north", to: P("roof"), slug: "roof" }, { dir: "west", to: P("dome"), slug: "dome" }],
  },
  [P("roof")]: { path: P("roof"), title: "The Roof", listed: true, exits: [{ dir: "south", to: P("observatory"), slug: "observatory" }] },
  [P("dome")]: { path: P("dome"), title: "The Dome", listed: true, exits: [{ dir: "east", to: P("observatory"), slug: "observatory" }] },
  [P("vault")]: { path: P("vault"), title: "Vault", listed: false, exits: [] },
};
const NOTE = 'A note on the bottom rung stops you: "Bring a lens of your own, or do not climb."';

interface Guest { name: string; at: string; items: string[]; solved: Set<string> }

/** What the world would answer: one reply per message, events, or a refusal naming the failing message. */
function world(opts: { taken?: Set<string>; fail?: (cmd: string, i: number) => WarrenTxError | null } = {}) {
  const sims: string[][] = [];
  const simulate = vi.fn((msgs: readonly AdenaMessage[]): Promise<Simulation> => {
    const cmds = msgs.map((m) => (m.type === "/vm.m_call" ? `${m.value.func}:${m.value.args.join(" ")}` : "?"));
    sims.push(cmds);
    for (const m of msgs) if (m.type !== "/vm.m_call" || m.value.caller !== TRIAL.address || m.value.pkg_path !== W) throw new Error("not a trial call");
    const returns: string[] = [];
    const events: ChainEvent[] = [];
    const ev = (type: string, attrs: Record<string, string>): void => { events.push({ kind: "world", type, attrs, pkgPath: W }); };
    let g: Guest | null = null;
    for (const [i, m] of msgs.entries()) {
      if (m.type !== "/vm.m_call") continue;
      const arg = m.value.args[0] ?? "";
      if (m.value.func === "Join") {
        if (opts.taken?.has(arg)) {
          return Promise.reject(new WarrenTxError({ code: "world-refusal", message: `the name ${arg} is taken`, worldText: `the name ${arg} is taken`, failedMsg: i }));
        }
        g = { name: arg, at: P("commons"), items: [], solved: new Set() };
        ev("Enter", { name: arg, room: g.at });
        returns.push(`Welcome to the Warren, ${arg}!\n== The Commons ==`);
        continue;
      }
      if (!g) throw new Error("Do before Join");
      const failure = opts.fail?.(arg, i) ?? null;
      if (failure) return Promise.reject(failure);
      const here = ROOMS[g.at];
      if (arg.startsWith("go ")) {
        const exit = here?.exits.find((x) => x.dir === arg.slice(3));
        if (!exit) { returns.push("You can't go that way."); continue; }
        if (exit.dir === "up" && !g.items.includes("brass lens")) { returns.push(NOTE); continue; }
        g.at = exit.to;
        ev("Enter", { name: g.name, room: g.at });
        returns.push(`== ${ROOMS[g.at]?.title ?? "?"} ==`);
      } else if (arg === "answer star" && g.at === P("library")) {
        g.items.push("silver feather");
        ev("Grant", { name: g.name, item: "silver feather", room: g.at });
        ev("Solved", { name: g.name, room: g.at });
        returns.push("The candles gutter.\nYou receive the silver feather.");
      } else if (arg === "inventory") {
        returns.push(g.items.length === 0 ? "You carry nothing." : `You carry: ${g.items.join(", ")}.`);
      } else {
        returns.push(`You ${arg} in ${ROOMS[g.at]?.title ?? "?"}.`);
      }
    }
    return Promise.resolve({ gasUsed: 1_000_000n, events, depositUgnot: 0n, returns });
  });
  const rooms = vi.fn((path: string): Promise<TrialRoom | null> => Promise.resolve(ROOMS[path] ?? null));
  return { sims, simulate, rooms };
}

function trialOver(w: ReturnType<typeof world>, names: number[] = []) {
  const rolls = [...names];
  return createTrial({
    worldPath: W, spawnPath: P("commons"), address: TRIAL.address,
    simulate: w.simulate, room: w.rooms,
    random: () => rolls.shift() ?? 0.5,
  });
}

const roomPanic = (i: number): WarrenTxError => new WarrenTxError({ code: "room-panic", message: "This room's code failed, so nothing happened.", worldText: "boom", failedMsg: i });

describe("the replay", () => {
  it("sends Join and the command as one simulation, and answers with the last reply", async () => {
    const w = world();
    const t = trialOver(w);
    const a = await t.run("talk to warden", P("commons"));
    expect(w.sims).toEqual([[`Join:${t.name}`, "Do:talk to warden"]]);
    expect(a).toMatchObject({ ok: true, lines: ["You talk to warden in The Commons."], first: true, used: 1, max: TRIAL_MAX_COMMANDS, walked: [] });
    expect(t.name).toMatch(/^guest-[a-z0-9]{6}$/u);
  });

  it("replays the earlier commands, so state carries from one to the next", async () => {
    const w = world();
    const t = trialOver(w);
    await t.run("look", P("commons"));
    const a = await t.run("choose 2", P("commons"));
    expect(w.sims[1]).toEqual([`Join:${t.name}`, "Do:look", "Do:choose 2"]);
    expect(a).toMatchObject({ ok: true, first: false, used: 2 });
  });

  it("walks the guest to the visitor's room first, then runs the command there", async () => {
    const w = world();
    const t = trialOver(w);
    const a = await t.run("answer star", P("library"));
    // one simulation to see the guest arrive, one for the command
    expect(w.sims).toEqual([
      [`Join:${t.name}`, "Do:go south", "Do:go east"],
      [`Join:${t.name}`, "Do:go south", "Do:go east", "Do:answer star"],
    ]);
    expect(a).toMatchObject({ ok: true, walked: ["south", "east"], gained: ["silver feather"], solved: true, roomPath: P("library"), nowPath: P("library") });
    expect(t.roomPath).toBe(P("library"));
    // the guest stays: the next command in the library walks nowhere, and the feather is still there
    const inv = await t.run("inventory", P("library"));
    expect(inv).toMatchObject({ ok: true, lines: ["You carry: silver feather."], walked: [], gained: [], solved: false });
  });

  it("reports a gated door in the room's own words, and does not knock twice", async () => {
    const w = world();
    const t = trialOver(w);
    const a = await t.run("look at telescope", P("observatory"));
    expect(a).toMatchObject({ ok: false, why: "blocked", worldText: NOTE, roomPath: P("library"), used: 1, first: true });
    expect(w.sims).toHaveLength(1);
    expect(t.roomPath).toBe(P("library"));
    const again = await t.run("dial 1234 on telescope", P("observatory"));
    expect(again).toMatchObject({ ok: false, why: "blocked", worldText: NOTE, first: false });
    expect(w.sims).toHaveLength(1);
    // back where the guest stands, the trial goes on from there
    const here = await t.run("inventory", P("library"));
    expect(here).toMatchObject({ ok: true, walked: [] });
  });

  it("quotes the gate's own words when it stops the guest part way, on the trial's first command", async () => {
    // to the roof: south, east, up (the gate), north; from the library, north leads nowhere
    const w = world();
    const t = trialOver(w);
    const a = await t.run("look", P("roof"));
    expect(a).toMatchObject({ ok: false, why: "blocked", worldText: NOTE, roomPath: P("library"), used: 1, first: true });
    expect(w.sims).toEqual([[`Join:${t.name}`, "Do:go south", "Do:go east", "Do:go up", "Do:go north"]]);
    expect(t.roomPath).toBe(P("library"));
    // the steps after the gate are not replayed
    expect(await t.run("inventory", P("library"))).toMatchObject({ ok: true, walked: [] });
    expect(w.sims.at(-1)).toEqual([`Join:${t.name}`, "Do:go south", "Do:go east", "Do:go up", "Do:inventory"]);
  });

  it("keeps no step after the gate, even one that walked the guest elsewhere", async () => {
    // to the dome: south, east, up (the gate), west; from the library, west leads back to the threshold
    const w = world();
    const t = trialOver(w);
    const a = await t.run("look", P("dome"));
    expect(a).toMatchObject({ ok: false, why: "blocked", worldText: NOTE, roomPath: P("library"), used: 1 });
    // one more simulation, without the last step, to see where the gate left the guest
    expect(w.sims).toEqual([
      [`Join:${t.name}`, "Do:go south", "Do:go east", "Do:go up", "Do:go west"],
      [`Join:${t.name}`, "Do:go south", "Do:go east", "Do:go up"],
    ]);
    expect(t.roomPath).toBe(P("library"));
    await t.run("inventory", P("library"));
    expect(w.sims.at(-1)).toEqual([`Join:${t.name}`, "Do:go south", "Do:go east", "Do:go up", "Do:inventory"]);
  });

  it("quotes the gate's words after a refused first command, and after starting over", async () => {
    const w = world({ fail: (cmd, i) => (cmd === "poke" ? roomPanic(i) : null) });
    const t = trialOver(w);
    expect(await t.run("poke", P("commons"))).toMatchObject({ ok: false, why: "refused", used: 1 });
    expect(await t.run("look", P("roof"))).toMatchObject({ ok: false, why: "blocked", worldText: NOTE, roomPath: P("library"), first: false });
    t.reset();
    expect(await t.run("look", P("roof"))).toMatchObject({ ok: false, why: "blocked", worldText: NOTE, roomPath: P("library"), first: true, used: 1 });
  });

  it("cannot walk into an unlisted room", async () => {
    const w = world();
    const a = await trialOver(w).run("look", P("vault"));
    expect(a).toMatchObject({ ok: false, why: "blocked", worldText: null, roomPath: P("commons") });
    expect(w.simulate).not.toHaveBeenCalled();
  });

  it("picks another guest name when someone holds it", async () => {
    // rolls of 0 make guest-aaaaaa
    const w = world({ taken: new Set(["guest-aaaaaa"]) });
    const t = trialOver(w, [0, 0, 0, 0, 0, 0]);
    const a = await t.run("look", P("commons"));
    expect(a.ok).toBe(true);
    expect(w.sims.map((s) => s[0])).toEqual(["Join:guest-aaaaaa", `Join:${t.name}`]);
    expect(t.name).not.toBe("guest-aaaaaa");
  });

  it(`stops at ${String(TRIAL_MAX_COMMANDS)} commands`, async () => {
    const w = world();
    const t = trialOver(w);
    for (let i = 1; i <= TRIAL_MAX_COMMANDS; i++) expect(await t.run("look", P("commons"))).toMatchObject({ ok: true, used: i });
    expect(w.sims.at(-1)).toHaveLength(TRIAL_MAX_COMMANDS + 1);
    const over = await t.run("look", P("commons"));
    expect(over).toMatchObject({ ok: false, why: "limit", used: TRIAL_MAX_COMMANDS });
    expect(w.simulate).toHaveBeenCalledTimes(TRIAL_MAX_COMMANDS);
  });

  it("shows the chain's refusal of the command itself, and leaves it out of later replays", async () => {
    const w = world({ fail: (cmd, i) => (cmd === "poke" ? roomPanic(i) : null) });
    const t = trialOver(w);
    await t.run("look", P("commons"));
    const a = await t.run("poke", P("commons"));
    expect(a).toMatchObject({ ok: false, why: "refused", used: 2 });
    expect(a.ok ? null : a.error?.code).toBe("room-panic");
    await t.run("look", P("commons"));
    expect(w.sims.at(-1)).toEqual([`Join:${t.name}`, "Do:look", "Do:look"]);
  });

  it("starts over when an earlier command no longer replays", async () => {
    let broken = false;
    const w = world({ fail: (cmd, i) => (broken && cmd === "look" && i === 1 ? roomPanic(i) : null) });
    const t = trialOver(w, [0, 0, 0, 0, 0, 0]);
    await t.run("look", P("commons"));
    const name = t.name;
    broken = true;
    const a = await t.run("inventory", P("commons"));
    expect(a).toMatchObject({ ok: false, why: "reset" });
    expect(t.used).toBe(0);
    expect(t.name).not.toBe(name);
  });

  it("fails closed when the guest's walk itself fails, and starts over when a walk that replayed before no longer does", async () => {
    // a room's panic on the way: not this room's answer to the command
    const onTheWay = world({ fail: (cmd, i) => (cmd === "go east" ? roomPanic(i) : null) });
    const t = trialOver(onTheWay);
    expect(await t.run("answer star", P("library"))).toMatchObject({ ok: false, why: "down", used: 0 });
    expect(t.roomPath).toBe(P("commons"));
    // the walk replayed in the first simulation, then failed in the second: the world moved
    let walks = 0;
    const flaky = world({ fail: (cmd, i) => (cmd === "go east" && ++walks === 2 ? roomPanic(i) : null) });
    const u = trialOver(flaky);
    expect(await u.run("answer star", P("library"))).toMatchObject({ ok: false, why: "reset" });
    expect(u.used).toBe(0);
  });

  it("does not start over when an earlier command fails for want of funds, gas or a deposit", async () => {
    let broken = false;
    const w = world({ fail: (cmd, i) => (broken && cmd === "look" && i === 1 ? new WarrenTxError({ code: "insufficient-funds", message: "out of GNOT", failedMsg: i }) : null) });
    const t = trialOver(w);
    await t.run("look", P("commons"));
    broken = true;
    expect(await t.run("inventory", P("commons"))).toMatchObject({ ok: false, why: "down", used: 1 });
    expect(t.used).toBe(1);
  });

  it("fails closed on anything that is not the room's answer", async () => {
    const cases: [string, WarrenTxError | Error][] = [
      ["network", new WarrenTxError({ code: "network", message: "Can't reach the network." })],
      ["rate limit", new WarrenTxError({ code: "network", message: "Can't reach the network.", detail: "HTTP 429" })],
      ["ante: short of fee money", new WarrenTxError({ code: "insufficient-funds", message: "Your account is out of GNOT." })],
      ["deposit cap on the command", new WarrenTxError({ code: "deposit-cap", message: "too much", failedMsg: 1 })],
      ["out of gas", new WarrenTxError({ code: "out-of-gas", message: "oog", failedMsg: 1 })],
      ["the trial account cannot join", new WarrenTxError({ code: "world-refusal", message: "already joined", worldText: "already joined", failedMsg: 0 })],
      ["not a chain error", new Error("boom")],
    ];
    for (const [label, err] of cases) {
      const w = world();
      w.simulate.mockImplementation(() => Promise.reject(err));
      const t = trialOver(w);
      expect(await t.run("look", P("commons")), label).toMatchObject({ ok: false, why: "down", used: 0 });
      expect(t.used, label).toBe(0);
    }
  });

  it("fails closed when the replies do not match the messages", async () => {
    const w = world();
    w.simulate.mockImplementation(() => Promise.resolve({ gasUsed: 1n, events: [], depositUgnot: 0n, returns: ["only one"] }));
    expect(await trialOver(w).run("look", P("commons"))).toMatchObject({ ok: false, why: "down" });
    w.simulate.mockImplementation(() => Promise.resolve({ gasUsed: 1n, events: [], depositUgnot: 0n }));
    expect(await trialOver(w).run("look", P("commons"))).toMatchObject({ ok: false, why: "down" });
  });

  it("keeps nothing of an answer that came after the caller gave up", async () => {
    const w = world();
    const t = trialOver(w);
    expect(await t.run("look", P("library"), () => false)).toMatchObject({ ok: false, why: "down" });
    expect(t.used).toBe(0);
    expect(t.roomPath).toBe(P("commons"));
  });
});

describe("opening the trial", () => {
  const net = (over: Partial<Network> = {}): Network => ({ ...LOCAL, trialAddress: TRIAL.address, trialPubKey: toBase64(TRIAL.pub), ...over });
  const rpc = (over: Partial<Rpc>): Rpc => {
    const no = (name: string) => (): Promise<never> => Promise.reject(new Error(`unexpected ${name}`));
    return {
      abciQuery: no("abciQuery"), status: no("status"), simulate: no("simulate"), broadcastCommit: no("broadcastCommit"),
      txByHash: no("txByHash"), gasPrice: no("gasPrice"), session: no("session"), sessions: no("sessions"),
      account: () => Promise.resolve({ address: TRIAL.address, accountNumber: "7", sequence: "0", ugnot: 5_000_000n, pubKeyB64: null }),
      ...over,
    };
  };
  const room = (): Promise<TrialRoom | null> => Promise.resolve(null);

  it("sends one unsigned tx: every message from the trial account, the trial's gas and a 1 ugnot fee", async () => {
    let sent: Uint8Array = new Uint8Array();
    const simulate = (b: Uint8Array): Promise<Simulation> => {
      sent = b;
      return Promise.resolve({ gasUsed: 1n, events: [], depositUgnot: 0n, returns: ["Welcome", "== The Commons =="] });
    };
    const t = await openTrial(net(), { spawnPath: P("commons"), room, rpc: rpc({ simulate }) });
    expect(await t.run("look", P("commons"))).toMatchObject({ ok: true, lines: ["== The Commons =="] });
    const tx = Tx.decode(sent);
    expect(tx.fee?.gas_wanted).toBe(TRIAL_GAS);
    expect(tx.fee?.gas_fee).toBe(`${String(TRIAL_FEE_UGNOT)}ugnot`);
    expect(tx.signatures[0]?.signature).toHaveLength(0);
    const calls = tx.messages.map((m) => MsgCall.decode(m.value));
    expect(calls.map((c) => [c.caller, c.func, c.args])).toEqual([[TRIAL.address, "Join", [t.name]], [TRIAL.address, "Do", ["look"]]]);
  });

  it("takes the chain's public key over the configured one, and gnokey's gpub form", async () => {
    const chainKey = rpc({ account: () => Promise.resolve({ address: TRIAL.address, accountNumber: "7", sequence: "1", ugnot: 5_000_000n, pubKeyB64: toBase64(TRIAL.pub) }) });
    await expect(openTrial(net({ trialPubKey: null }), { spawnPath: P("commons"), room, rpc: chainKey })).resolves.toBeDefined();
    // test1's key and address, as `gnokey list` prints them
    const gpub = "gpub1pgfj7ard9eg82cjtv4u4xetrwqer2dntxyfzxz3pq0skzdkmzu0r9h6gny6eg8c9dc303xrrudee6z4he4y7cs5rnjwmyf40yaj";
    const test1 = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
    const r = rpc({ account: () => Promise.resolve({ address: test1, accountNumber: "1", sequence: "0", ugnot: 5_000_000n, pubKeyB64: null }) });
    await expect(openTrial(net({ trialAddress: test1, trialPubKey: gpub }), { spawnPath: P("commons"), room, rpc: r })).resolves.toBeDefined();
  });

  it("refuses an account that is missing, short of funds, or has no key of its own", async () => {
    const open = (n: Network, r: Rpc): Promise<unknown> => openTrial(n, { spawnPath: P("commons"), room, rpc: r });
    await expect(open(net({ trialAddress: null }), rpc({}))).rejects.toBeInstanceOf(TrialUnavailable);
    await expect(open(net(), rpc({ account: () => Promise.resolve(null) }))).rejects.toBeInstanceOf(TrialUnavailable);
    await expect(open(net(), rpc({ account: () => Promise.resolve({ address: TRIAL.address, accountNumber: "7", sequence: "0", ugnot: 900_000n, pubKeyB64: null }) })))
      .rejects.toBeInstanceOf(TrialUnavailable);
    await expect(open(net({ trialPubKey: null }), rpc({}))).rejects.toBeInstanceOf(TrialUnavailable);
    await expect(open(net({ trialPubKey: toBase64(newSessionKey().pub) }), rpc({}))).rejects.toBeInstanceOf(TrialUnavailable);
    await expect(open(net({ trialPubKey: "not a key" }), rpc({}))).rejects.toBeInstanceOf(TrialUnavailable);
    const down = new WarrenTxError({ code: "network", message: "Can't reach the network." });
    await expect(open(net(), rpc({ account: () => Promise.reject(down) }))).rejects.toBe(down);
  });
});

describe("the terminal's side", () => {
  it("takes what the ghost is nudged for, and a look or an examine where the guest stands, until the trial is used up", () => {
    const look = [{ lane: "world", kind: "title", text: "The Commons" }] as const;
    try {
      expect(wantsTrial(parse("talk to warden"), [nudge()], P("commons"))).toBe(true);
      expect(wantsTrial(parse("look"), look, P("commons"))).toBe(false);
      trialState.at = P("commons");
      expect(wantsTrial(parse("look"), look, P("commons"))).toBe(true);
      expect(wantsTrial(parse("examine fountain"), look, P("commons"))).toBe(true);
      expect(wantsTrial(parse("who"), look, P("commons"))).toBe(false);
      // the guest stands elsewhere: the ghost looks for itself
      expect(wantsTrial(parse("look"), look, P("library"))).toBe(false);
      trialState.over = true;
      expect(wantsTrial(parse("talk to warden"), [nudge()], P("commons"))).toBe(false);
      expect(wantsTrial(parse("look"), look, P("commons"))).toBe(false);
    } finally {
      trialState.at = null;
      trialState.over = false;
    }
  });

  it("leaves a look or an examine to the ghost for a minute after the trial failed to answer", () => {
    const look = [{ lane: "world", kind: "title", text: "The Commons" }] as const;
    try {
      trialState.at = P("commons");
      trialState.quietUntil = 60_000;
      expect(wantsTrial(parse("look"), look, P("commons"), 59_999)).toBe(false);
      expect(wantsTrial(parse("examine fountain"), look, P("commons"), 59_999)).toBe(false);
      // what only the trial can answer still goes to it
      expect(wantsTrial(parse("talk to warden"), [nudge()], P("commons"), 59_999)).toBe(true);
      expect(wantsTrial(parse("look"), look, P("commons"), 60_000)).toBe(true);
    } finally {
      trialState.at = null;
      trialState.quietUntil = 0;
    }
  });

  it("is on only with a well-formed address", () => {
    expect(trialAddressOf(TRIAL.address)).toBe(TRIAL.address);
    expect(trialAddressOf(undefined)).toBeNull();
    expect(trialAddressOf("")).toBeNull();
    expect(trialAddressOf(`${TRIAL.address} `)).toBeNull();
    expect(trialAddressOf(TRIAL.address.toUpperCase())).toBeNull();
    expect(LOCAL.trialAddress).toBeNull();
  });

  it("knows the nudge it replaces", () => {
    expect(isNudge([nudge()])).toBe(true);
    expect(isNudge([{ lane: "client", kind: "hint", text: "A ghost can only look closely at what lies on the floor." }, nudge()])).toBe(true);
    expect(isNudge([{ lane: "world", kind: "refusal", text: GHOST_NUDGE }])).toBe(false);
    expect(isNudge([{ lane: "world", kind: "prose", text: "Exits: south" }])).toBe(false);
  });

  it("refuses what needs a player's main key, and speech, in one sentence each", () => {
    for (const verb of ["give feather to ada", "drop feather", "tip", "leave", "'hello", ":waves"]) {
      const l = trialRefusal(parse(verb));
      expect(l, verb).not.toBeNull();
      expect(l?.trial).toBe(true);
      expect(l?.text.split(/[.:] /u).length, verb).toBeLessThanOrEqual(2);
    }
    expect(trialRefusal(parse("talk to warden"))).toBeNull();
    expect(trialRefusal(parse("take feather"))).toBeNull();
  });

  it("labels every line it makes", () => {
    expect(trialReceipt(3, 20)).toBe(`${TRIAL_LABEL} · 3 of 20`);
    expect(TRIAL_LABEL).toBe("trial · simulated · not saved");
    expect(TRIAL_TAG).toMatch(/not saved/u);
    const lines = [
      ...blockedLines(`${NOTE}\nsecond line`, "The Lamplit Library"),
      ...blockedLines(null, null),
      ...refusedLines(roomPanic(1)),
      ...refusedLines(new WarrenTxError({ code: "world-refusal", message: "You can't do that here.", worldText: "You can't do that here." })),
      keptLine(["silver feather"], true),
    ];
    for (const l of lines) expect(l?.trial).toBe(true);
    expect(blockedLines(NOTE, "The Lamplit Library").map((l) => l.text)).toEqual([
      "Your trial guest was stopped on the way here:", NOTE, "It stands in The Lamplit Library, so this room's code did not run.",
    ]);
    // a room's words stay in the world's lane, never Warren's
    expect(refusedLines(roomPanic(1)).map((l) => [l.lane, l.text])).toEqual([
      ["client", "This room's code failed, so nothing happened. It said:"], ["world", "boom"],
    ]);
    expect(keptLine([], false)).toBeNull();
    // joining does not keep what the guest got: a new player earns it again
    expect(keptLine(["silver feather"], true)?.text).toBe("In a trial nothing is kept, the silver feather included: type play to earn it for real.");
    expect(keptLine(["silver feather", "brass lens"], false)?.text).toBe("In a trial nothing is kept, the silver feather and the brass lens included: type play to earn them for real.");
    expect(keptLine([], true)?.text).toBe("In a trial nothing is kept, this solve included: type play to solve this room for real.");
    expect(limitLine(20).text).toBe("That was the trial: 20 commands, none of them saved.");
  });
});
