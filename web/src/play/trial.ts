// The ghost trial (docs/design-web.md §1.3): a visitor with no wallet types a
// command, and the room's deployed code answers a simulated guest. Each
// command sends one unsigned transaction to `.app/simulate`:
//
//     [ Join(<guest>), Do(<earlier command>), …, Do(<this command>) ]
//
// Every message's caller is the network's trial account: a plain, funded
// account that never signs and never joins (config: trialAddress). The
// signature is empty, so the bytes can never be broadcast, and a simulation
// commits nothing. State carries from message to message inside the one
// transaction, so replaying the earlier commands puts the guest where the
// visitor left it. The node charges the replay's storage deposits against
// the trial account's balance (in the simulation only), so that balance must
// cover them, or the simulation fails and the visitor gets the nudge.
//
// Loaded with the play engine (src/play/engine.ts), never at first paint.

import {
  type AdenaMessage, type ChainEvent, type Rpc, type Simulation, WarrenTxError, addressFromPubKey, callMessage, createRpc, isAddress,
  pubKeyFromBase64, pubKeyFromBech32, unsignedTx,
} from "@warren/session-signer";
import type { Network } from "../config/networks.ts";

/** The most commands a visitor may try. Measured on Onyx: Join and 15 commands used 48M gas in about 0.3 s. */
export const TRIAL_MAX_COMMANDS = 20;
/** The most messages one replay may hold: Join, the visitor's commands and the guest's walking. */
export const TRIAL_MAX_MESSAGES = 64;
/** Gas wanted: under the block limit (3,000,000,000 on Onyx and mainnet), far over 64 messages (about 2M to 9M each). */
export const TRIAL_GAS = 600_000_000n;
/** Simulation skips the minimum gas price, so the smallest valid fee does (a zero fee is refused as non-canonical). */
export const TRIAL_FEE_UGNOT = 1n;
/**
 * Below this balance the trial is not offered. The node charges a replay's
 * storage deposits against the account (in the simulation only). Measured
 * on Onyx: Join and one command lock 0.33 GNOT; Join and 20 commands (the
 * whole Star Chart, then a wander through every launch room: 47 messages
 * with the walking) 1.107 GNOT; 64 messages, the most a replay holds (the
 * Star Chart, a first visit to each of the six listed rooms, then walking
 * to and fro) 1.147 GNOT. A world with more rooms can need more: then the
 * simulation fails and the visitor gets the nudge.
 */
export const TRIAL_MIN_UGNOT = 1_500_000n;
/** How long one request to the node may take before the trial gives up on it (one try, no retry). */
export const TRIAL_TIMEOUT_MS = 10_000;
/** Enter events a replay's Join emits: Join puts the guest in the spawn through enterRoom, once (world.gno Join). */
const JOIN_ENTERS = 1;

export interface TrialExit { readonly dir: string; readonly to: string; readonly slug: string }
/** What the guest's walking needs of RoomJSON (a Room fits). */
export interface TrialRoom { readonly path: string; readonly listed: boolean; readonly exits: readonly TrialExit[] }

export interface TrialDeps {
  readonly worldPath: string;
  /** WorldJSON.spawn: where Join puts the guest. */
  readonly spawnPath: string;
  /** The trial account: the caller of every message. */
  readonly address: string;
  /** Simulate these messages as one unsigned tx (trialSimulator); a refusal throws a mapped WarrenTxError. */
  simulate(msgs: readonly AdenaMessage[]): Promise<Simulation>;
  /** RoomJSON by path. */
  room(path: string): Promise<TrialRoom | null>;
  /** For guest names; tests pass their own. */
  readonly random?: () => number;
}

export type TrialAnswer =
  | {
    readonly ok: true;
    /** The world's reply to this command, split on line breaks (untrusted text). */
    readonly lines: readonly string[];
    /** Exits the guest walked first, to stand where the visitor stands. */
    readonly walked: readonly string[];
    /** The room the guest stood in for the command, and the room it stands in now (paths). */
    readonly roomPath: string;
    readonly nowPath: string;
    /** Items the command gave the guest, by name. */
    readonly gained: readonly string[];
    readonly solved: boolean;
    /** This was the trial's first command. */
    readonly first: boolean;
    readonly name: string;
    readonly used: number;
    readonly max: number;
  }
  | {
    readonly ok: false;
    /**
     * limit: the trial is used up. blocked: the guest cannot get to the
     * visitor's room. refused: the chain refused this command, in the world's
     * or the room's own words (`error`). reset: an earlier command no longer
     * replays, so the trial started over. down: anything else; the caller
     * shows the usual nudge.
     */
    readonly why: "limit" | "blocked" | "refused" | "reset" | "down";
    /** blocked: what the world said when the guest was stopped (untrusted), or null when there was no way at all. */
    readonly worldText: string | null;
    /** blocked: where the guest stands. */
    readonly roomPath: string | null;
    /** refused: the mapped refusal. */
    readonly error: WarrenTxError | null;
    readonly first: boolean;
    readonly used: number;
    readonly max: number;
  };

export interface Trial {
  /**
   * Try one command as the guest, in the room the visitor is looking at
   * (`visitorRoom`, a path): the guest walks there first if it stands
   * elsewhere. `alive()` false means the caller stopped waiting: the answer
   * is then dropped and nothing of it is kept.
   */
  run(command: string, visitorRoom: string, alive?: () => boolean): Promise<TrialAnswer>;
  reset(): void;
  readonly name: string;
  readonly used: number;
  readonly roomPath: string;
}

const NAME_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
const TAKEN = /^the name [a-z0-9_-]{3,16} is taken$/u;

function guestName(rnd: () => number): string {
  let s = "guest-";
  for (let i = 0; i < 6; i++) s += NAME_CHARS[Math.floor(rnd() * NAME_CHARS.length) % NAME_CHARS.length] ?? "x";
  return s;
}

function cryptoRandom(): number {
  const [n] = crypto.getRandomValues(new Uint32Array(1));
  return n / 0x1_0000_0000;
}

type WorldEvent = Extract<ChainEvent, { kind: "world" }>;
/** One step of the guest's walk: the exit it takes and the room that exit leads to, as RoomJSON says. */
interface Step { readonly dir: string; readonly to: string }

export function createTrial(d: TrialDeps): Trial {
  const rnd = d.random ?? cryptoRandom;
  let name = guestName(rnd);
  /** The Do commands replayed after Join, oldest first. */
  let log: string[] = [];
  let at = d.spawnPath;
  /** The guest's Enter events in Join and the log: where this command's own begin. */
  let enters = JOIN_ENTERS;
  let grants = 0;
  let solves = 0;
  let used = 0;
  let started = false;
  /** The last walk that was stopped: from where it stopped, the same walk is not tried again until something changes. */
  let stopped: { from: string; to: string; worldText: string | null; at: string } | null = null;

  const mine = (events: readonly ChainEvent[], type: string): WorldEvent[] =>
    events.filter((e): e is WorldEvent => e.kind === "world" && e.pkgPath === d.worldPath && e.type === type && e.attrs["name"] === name);
  const whereAfter = (events: readonly ChainEvent[]): string => mine(events, "Enter").at(-1)?.attrs["room"] ?? d.spawnPath;

  /** Simulate Join and `commands`; a taken guest name is replaced (twice at most). */
  async function sim(commands: readonly string[]): Promise<Simulation> {
    for (let attempt = 0; ; attempt++) {
      const msgs = [
        callMessage(d.address, d.worldPath, "Join", [name]),
        ...commands.map((c) => callMessage(d.address, d.worldPath, "Do", [c])),
      ];
      try {
        const s = await d.simulate(msgs);
        // every Join and Do returns one string: anything else is not an answer this trial can read
        if (s.returns?.length !== msgs.length) throw new WarrenTxError({ code: "unknown", message: "The simulation's replies do not match its messages." });
        return s;
      } catch (e) {
        if (attempt < 2 && e instanceof WarrenTxError && e.failedMsg === 0 && TAKEN.test(e.worldText ?? "")) {
          name = guestName(rnd);
          continue;
        }
        throw e;
      }
    }
  }

  /** Shortest walk between two rooms through listed rooms' exits (breadth first): each step's exit and the room it leads to; null if there is none. */
  async function route(from: string, to: string): Promise<Step[] | null> {
    const seen = new Map<string, Step[]>([[from, []]]);
    const queue = [from];
    for (let fetched = 0; queue.length > 0 && fetched < 32; fetched++) {
      const here = queue.shift() ?? "";
      const steps = seen.get(here) ?? [];
      if (here === to) return steps;
      const room = await d.room(here);
      if (!room || (!room.listed && room.path !== d.spawnPath)) continue;
      for (const x of room.exits) {
        if (x.slug === "" || seen.has(x.to)) continue;
        seen.set(x.to, [...steps, { dir: x.dir, to: x.to }]);
        queue.push(x.to);
      }
    }
    return seen.get(to) ?? null;
  }

  function reset(): void {
    name = guestName(rnd);
    log = [];
    at = d.spawnPath;
    enters = JOIN_ENTERS;
    grants = 0;
    solves = 0;
    used = 0;
    started = false;
    stopped = null;
  }

  async function run(command: string, visitorRoom: string, alive: () => boolean = () => true): Promise<TrialAnswer> {
    const first = !started;
    const fail = (why: Extract<TrialAnswer, { ok: false }>["why"], more: { worldText?: string | null; roomPath?: string | null; error?: WarrenTxError | null } = {}): TrialAnswer => ({
      ok: false, why, worldText: more.worldText ?? null, roomPath: more.roomPath ?? null, error: more.error ?? null,
      first, used, max: TRIAL_MAX_COMMANDS,
    });

    /**
     * A refused simulation. Messages 1 to `replayed` are the earlier commands
     * (and walks) that replayed last time; `last` is this command's message,
     * or -1 when the simulation was only the guest's walk.
     */
    const refusal = (e: unknown, replayed: number, last: number): TrialAnswer => {
      // Join (message 0), the ante handler (null), the node, or a reply this trial cannot read
      if (!(e instanceof WarrenTxError) || e.failedMsg === null || e.failedMsg === 0) return fail("down");
      // only the world's or a room's own refusal says something about the world; the rest (a deposit, gas, funds) does not
      const theirs = e.code === "world-refusal" || e.code === "room-panic";
      if (e.failedMsg <= replayed) {
        if (!theirs) return fail("down");
        // an earlier command no longer replays: the live world moved under the trial
        reset();
        return fail("reset");
      }
      if (e.failedMsg === last && theirs) return fail("refused", { error: e });
      return fail("down");
    };

    if (used >= TRIAL_MAX_COMMANDS) return fail("limit");
    if (!alive()) return fail("down");
    let steps: Step[] = [];
    if (visitorRoom !== at) {
      if (stopped !== null && stopped.from === at && stopped.to === visitorRoom) {
        return fail("blocked", { worldText: stopped.worldText, roomPath: stopped.at });
      }
      const found = await route(at, visitorRoom);
      if (!alive()) return fail("down");
      if (found === null) return fail("blocked", { roomPath: at });
      steps = found;
    }
    let walk = steps.map((s) => `go ${s.dir}`);
    if (2 + log.length + walk.length > TRIAL_MAX_MESSAGES) return fail("limit");

    let walkedEnters = enters;
    if (walk.length > 0) {
      let r: Simulation;
      try {
        r = await sim([...log, ...walk]);
      } catch (e) {
        return alive() ? refusal(e, log.length, -1) : fail("down");
      }
      if (!alive()) return fail("down");
      if (whereAfter(r.events) !== visitorRoom) {
        // The rooms the guest entered on this walk, in order (`enters` counts Join's and the log's). The first step
        // that did not enter the room the route expects stopped the guest (a gate, or a room's own verb that took it
        // elsewhere), and its reply is the room's own words. The steps after it are not kept: from where the guest
        // stood they could lead anywhere.
        const went = mine(r.events, "Enter").slice(enters).map((e) => e.attrs["room"] ?? "");
        let k = 0;
        while (k < steps.length - 1 && went[k] === steps[k]?.to) k++;
        walk = walk.slice(0, k + 1);
        // When a later step moved the guest, one more simulation, without those steps, shows where it stands.
        if (walk.length < steps.length && went.length > k) {
          try {
            r = await sim([...log, ...walk]);
          } catch (e) {
            return alive() ? refusal(e, log.length, -1) : fail("down");
          }
          if (!alive()) return fail("down");
        }
        const stood = whereAfter(r.events);
        const said = r.returns?.[1 + log.length + k] ?? null;
        stopped = { from: stood, to: visitorRoom, worldText: said, at: stood };
        log = [...log, ...walk];
        at = stood;
        enters = mine(r.events, "Enter").length;
        started = true;
        used++;
        return fail("blocked", { worldText: said, roomPath: stood });
      }
      walkedEnters = mine(r.events, "Enter").length;
    }

    const commands = [...log, ...walk, command];
    let r: Simulation;
    try {
      r = await sim(commands);
    } catch (e) {
      if (!alive()) return fail("down");
      const out = refusal(e, log.length + walk.length, commands.length);
      if (out.ok || out.why !== "refused") return out;
      // refused: the walk stands (it replayed), the command does not (it aborted the transaction)
      log = [...log, ...walk];
      at = visitorRoom;
      enters = walkedEnters;
      started = true;
      used++;
      return { ...out, used };
    }
    if (!alive()) return fail("down");
    const g = mine(r.events, "Grant");
    const s = mine(r.events, "Solved").length;
    const answer: TrialAnswer = {
      ok: true,
      lines: (r.returns?.at(-1) ?? "").split("\n"),
      walked: steps.map((x) => x.dir),
      roomPath: visitorRoom,
      nowPath: whereAfter(r.events),
      gained: g.slice(grants).map((e) => e.attrs["item"] ?? "").filter((x) => x !== ""),
      solved: s > solves,
      first,
      name,
      used: used + 1,
      max: TRIAL_MAX_COMMANDS,
    };
    log = commands;
    at = answer.nowPath;
    enters = mine(r.events, "Enter").length;
    grants = g.length;
    solves = s;
    used++;
    started = true;
    stopped = null;
    return answer;
  }

  return {
    run, reset,
    get name() { return name; },
    get used() { return used; },
    get roomPath() { return at; },
  };
}

/** The trial account's public key: the chain's, once it has one, or the configured one (base64 or gnokey's gpub). */
function trialKey(chainKey: string | null, configured: string | null): Uint8Array | null {
  for (const k of [chainKey, configured]) {
    if (k === null || k === "") continue;
    try {
      return k.startsWith("gpub1") ? pubKeyFromBech32(k) : pubKeyFromBase64(k);
    } catch {
      // not a key: try the next
    }
  }
  return null;
}

/** Why the trial cannot run on this network right now. */
export class TrialUnavailable extends Error {
  override readonly name = "TrialUnavailable";
}

export interface OpenTrialOptions {
  readonly spawnPath: string;
  room(path: string): Promise<TrialRoom | null>;
  /** Tests pass their own RPC. */
  readonly rpc?: Rpc;
}

/**
 * The trial for `net`, after checking its account: it exists, holds at least
 * TRIAL_MIN_UGNOT, and its public key (the chain's, or the configured one)
 * is its own. Throws TrialUnavailable, or the RPC's WarrenTxError.
 */
export async function openTrial(net: Network, o: OpenTrialOptions): Promise<Trial> {
  const address = net.trialAddress;
  if (address === null || !isAddress(address)) throw new TrialUnavailable("no trial account is set for this network");
  // one try, a short wait: a trial that cannot answer quickly gives way to the nudge
  const rpc = o.rpc ?? createRpc(net.rpcUrl, { timeoutMs: TRIAL_TIMEOUT_MS, retryDelaysMs: [] });
  const acct = await rpc.account(address);
  if (acct === null) throw new TrialUnavailable("the trial account does not exist");
  if (acct.ugnot < TRIAL_MIN_UGNOT) throw new TrialUnavailable("the trial account is short of funds");
  const pub = trialKey(acct.pubKeyB64, net.trialPubKey);
  if (pub === null || addressFromPubKey(pub) !== address) throw new TrialUnavailable("no public key for the trial account");
  return createTrial({
    worldPath: net.worldPath, spawnPath: o.spawnPath, address,
    simulate: trialSimulator(rpc, pub),
    room: (p) => o.room(p),
  });
}

/** One unsigned tx of `msgs` through `.app/simulate`: an empty signature, the trial's gas and its 1 ugnot fee. */
export function trialSimulator(rpc: Rpc, pub: Uint8Array): (msgs: readonly AdenaMessage[]) => Promise<Simulation> {
  return (msgs) => rpc.simulate(unsignedTx({ msgs, gasWanted: TRIAL_GAS, feeUgnot: TRIAL_FEE_UGNOT, memo: "" }, pub));
}

let shared: { readonly p: Promise<Trial>; failedAt: number | null } | null = null;
/** After a failed open, wait this long before trying again. */
const RETRY_OPEN_MS = 60_000;

/** This page's trial (one guest per page), opened on first use. */
export function pageTrial(net: Network, o: OpenTrialOptions): Promise<Trial> {
  if (shared !== null && (shared.failedAt === null || Date.now() - shared.failedAt < RETRY_OPEN_MS)) return shared.p;
  const entry: { p: Promise<Trial>; failedAt: number | null } = { p: openTrial(net, o), failedAt: null };
  entry.p.catch(() => { entry.failedAt = Date.now(); });
  shared = entry;
  return entry.p;
}
