// The pool: a few sponsor accounts, each lent to one guest at a time.
//
// A lease is one transaction signed by the pool account: revoke every
// session the account has, Join under a fresh guest name, and grant the
// guest's key a session that may call only the world, spend at most the
// cap (fees and storage deposits, never refilled) and ends at an expiry.
// A release is one transaction too: revoke every session, then Leave, which
// burns the guest's items, frees the name and refunds most of the deposit.
// An account is lent again only after a release, so no earlier guest's key
// can ever drive the next guest (a session survives Leave; measured).
//
// Staged passes start part-way into the Star Chart: the pool account
// itself plays the first nine commands (to the Lamplit Library holding the
// brass lens) before any guest gets a key, so the guest's session needs a
// much smaller cap. Burn per finished run is about the same; the worst a
// pass can lose is its cap.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  WarrenTxError, adenaKey, addressFromPubKey, callMessage, fromBase64, grantMessage, revokeMessage,
  type KeyPair, type SessionInfo, type TxOutcome,
} from "@warren/session-signer";
import type { Chain } from "./chain.ts";
import { GUEST_MEMO, type Pass, type PassKind } from "./codes.ts";
import { dayOf, refusal } from "./limits.ts";
import type { Sponsor } from "./sponsor.ts";
import type { Closed, Lease, PoolState, Slot, Store } from "./store.ts";
import { revokeAllMsg, sendMsg, type PoolMsg } from "./tx.ts";

/** Where each kind of pass starts, and what the pool account plays to get there. */
export const STAGES: Readonly<Record<PassKind, { readonly start: string; readonly commands: readonly string[] }>> = {
  full: { start: "commons", commands: [] },
  staged: { start: "library", commands: ["s", "e", "read riddle", "answer star", "w", "w", "assemble lens", "e", "e"] },
};

/**
 * Defaults per kind, sized for Onyx, the one network this service is for
 * (services/guestpass/README.md, "Two kinds of pass" and "Costs measured").
 * Onyx's world stores more per step than this tree does on a local gnodev,
 * so the Onyx tour (the root README's tour table) sets the sizes:
 *
 *   full: the tour's 17 session-key commands paid 1.145 GNOT on Onyx; on a
 *   local gnodev the same route drew 0.839 to 0.928 GNOT. A cap of 1.5 GNOT
 *   leaves about 0.35 GNOT for wandering. Reserve: Join's deposit (0.253 on
 *   Onyx) plus the lend and release fees.
 *
 *   staged: the last five commands (look, read atlas, up, dial, examine)
 *   come to about 0.34 GNOT at the tour's Onyx prices, 0.230 to 0.257 locally.
 *   A cap of 0.5 GNOT leaves about 0.16. Reserve: Join plus the nine staging
 *   commands come to about 0.94 GNOT at Onyx prices (0.786 to 0.842 locally),
 *   drawn from the account before the grant.
 */
export const KIND_DEFAULTS: Readonly<Record<PassKind, { readonly capUgnot: bigint; readonly reserveUgnot: bigint }>> = {
  full: { capUgnot: 1_500_000n, reserveUgnot: 400_000n },
  staged: { capUgnot: 500_000n, reserveUgnot: 1_200_000n },
};

/** Stagings that may fail in a row before staging stops and the last account is held for a person to look at. */
export const STAGING_FAILURE_LIMIT = 3;

export interface PoolConfig {
  /** accounts 1..size of the sponsor */
  readonly size: number;
  readonly kind: PassKind;
  readonly capUgnot: bigint;
  /** what an account needs beyond the cap: Join, staging, the lease and release fees */
  readonly reserveUgnot: bigint;
  readonly ttlSec: number;
  /** no pass is issued while the pool (treasury and accounts, liquid) holds less than this */
  readonly floorUgnot: bigint;
  readonly dailyPasses: number;
  /** burn today plus the caps of live passes may not pass this */
  readonly dailyBurnUgnot: bigint;
  /** staged kind: how many accounts to keep staged and waiting */
  readonly prepared: number;
  /** a pass whose transaction stores more than this in a realm other than the world ends at once */
  readonly foreignDepositUgnot: bigint;
  /** a pass with less than this left is released (it cannot pay for a command) */
  readonly minLeftUgnot: bigint;
  /** one pass per client per this many seconds */
  readonly perClientSec: number;
  /** a client whose pass flagged a room or paid storage elsewhere gets none for this long */
  readonly banSec: number;
  /**
   * The dispenser lends nothing while the watcher has not read this many of
   * the chain's latest blocks: a pass is not lent unwatched. 0 turns the
   * check off (the minting tool, and tests that run no watcher).
   */
  readonly maxWatchLag: number;
  /**
   * Revoke an account's sessions one /auth.m_revoke_session each, not with
   * one /auth.m_revoke_all_sessions: for a chain whose build lacks the
   * second (checked on gnodev v1.8.1 only).
   */
  readonly revokeEach: boolean;
}

export function defaultConfig(kind: PassKind = "staged"): PoolConfig {
  return {
    size: 10,
    kind,
    capUgnot: KIND_DEFAULTS[kind].capUgnot,
    reserveUgnot: KIND_DEFAULTS[kind].reserveUgnot,
    ttlSec: 2 * 3600,
    floorUgnot: 5_000_000n,
    dailyPasses: 40,
    dailyBurnUgnot: 25_000_000n,
    prepared: 2,
    foreignDepositUgnot: 0n,
    minLeftUgnot: 15_000n,
    perClientSec: 6 * 3600,
    banSec: 7 * 86_400,
    maxWatchLag: 20,
    revokeEach: false,
  };
}

export type PoolErrorCode =
  | "bad-key" | "key-used" | "rate-limited" | "banned" | "has-pass" | "daily-limit" | "below-floor" | "pool-empty"
  | "not-found" | "bad-token" | "busy" | "chain";

export class PoolError extends Error {
  override readonly name = "PoolError";
  readonly code: PoolErrorCode;
  readonly retryAfterSec: number;
  constructor(code: PoolErrorCode, message: string, retryAfterSec = 0) {
    super(message);
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

export interface IssueRequest {
  /** the guest's session public key, 33 bytes compressed */
  readonly pub: Uint8Array;
  /** the client's id (limits.ts clientId); "" for a minted pass */
  readonly client: string;
  readonly source: "dispenser" | "minted";
  /** staged kind with no account waiting: stage one now (the minting tool) instead of refusing */
  readonly prepareNow?: boolean;
}

export interface Issued {
  readonly pass: Pass;
  /** a secret the holder sends to return the pass early; "" for minted passes */
  readonly returnToken: string;
}

export interface AccountReport {
  readonly index: number;
  readonly address: string;
  readonly status: string;
  readonly ugnot: string;
  readonly name: string;
  readonly note: string;
  readonly lease: { readonly id: string; readonly source: string; readonly expiresAt: number; readonly spendUsed: string; readonly spendLimit: string } | null;
}

export interface Report {
  readonly chainId: string;
  readonly world: string;
  readonly kind: PassKind;
  readonly start: string;
  readonly capUgnot: string;
  readonly ttlSec: number;
  readonly floorUgnot: string;
  readonly treasury: { readonly address: string; readonly ugnot: string };
  /** liquid ugnot in the treasury and every account */
  readonly floatUgnot: string;
  readonly belowFloor: boolean;
  /** what live guests have spent so far (fees and deposits), ugnot */
  readonly drawnUgnot: string;
  readonly burn: { readonly totalUgnot: string; readonly todayUgnot: string; readonly transferFeesUgnot: string; readonly perClosedPassUgnot: string };
  readonly passes: { readonly total: number; readonly today: number; readonly live: number; readonly ready: number; readonly idle: number; readonly held: number };
  /** the next height the watcher reads, and how many of the chain's blocks it has not read yet */
  readonly watch: { readonly from: number; readonly lag: number };
  /** stagings that failed in a row; staging stops at STAGING_FAILURE_LIMIT */
  readonly stagingFailures: number;
  readonly accounts: readonly AccountReport[];
  readonly recent: readonly Closed[];
}

/** The list anyone can use to leave pool traffic out of usage counts. */
export interface PublicList {
  readonly about: string;
  readonly chainId: string;
  readonly world: string;
  readonly treasury: string;
  readonly accounts: readonly string[];
  readonly names: readonly { readonly account: string; readonly name: string; readonly joined: number; readonly left: number | null }[];
  readonly updated: string;
}

const sha256hex = (s: string): string => createHash("sha256").update(s).digest("hex");

function guestName(): string {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  return `guest-${Array.from(randomBytes(6), (b) => abc[b % abc.length] ?? "x").join("")}`;
}

function short(e: unknown): string {
  const s = e instanceof WarrenTxError ? `${e.code}: ${e.message}${e.detail !== "" ? ` (${e.detail})` : ""}` : e instanceof Error ? e.message : String(e);
  return s.slice(0, 300);
}

/**
 * A lend that changed nothing on chain: refused at simulation or by the
 * mempool, or landed and failed (which reverts every message and only costs
 * the fee). The account is as it was before the attempt.
 */
class Refused extends Error {
  override readonly name = "Refused";
  constructor(cause: unknown) {
    super(short(cause), { cause });
  }
}

/** Runs the sends of a lend. Any failure but "sent and not confirmed" (which may still land) becomes Refused. */
async function unchangedOnFailure<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof WarrenTxError && (e.code === "unconfirmed" || e.sentHash !== null)) throw e;
    throw new Refused(e);
  }
}

const FRESH_KEY = "This key's address is already an account on chain. A guest pass needs a fresh key: make a new one.";

/** What issue() reserved, so a failed attempt can be undone. */
interface Reservation {
  readonly slot: Slot;
  readonly day: string;
  /** the client's lastIssue before this attempt, or null for a minted pass */
  readonly prevLast: number | null;
}

export type Log = (line: string) => void;

export class Pool {
  private readonly keys = new Map<number, KeyPair>();
  private tail: Promise<unknown> = Promise.resolve();
  private floatCache: { at: number; ugnot: bigint } | null = null;
  /** account index → the client a lend is in progress for ("" for a minted pass): counts as that client's live pass */
  private readonly pending = new Map<number, string>();
  /** why staging last paused, so the log says it once */
  private stagingPause = "";

  private readonly chain: Chain;
  private readonly sponsor: Sponsor;
  private readonly store: Store;
  readonly cfg: PoolConfig;
  private readonly state: PoolState;
  private readonly log: Log;
  private readonly clock: () => number;

  private constructor(chain: Chain, sponsor: Sponsor, store: Store, cfg: PoolConfig, state: PoolState, log: Log, clock: () => number) {
    this.chain = chain;
    this.sponsor = sponsor;
    this.store = store;
    this.cfg = cfg;
    this.state = state;
    this.log = log;
    this.clock = clock;
  }

  /** Opens (or creates) the pool in `store`. Interrupted steps from an earlier run are marked dirty, to be released. */
  static async open(chain: Chain, sponsor: Sponsor, store: Store, cfg: PoolConfig, log: Log = () => undefined, clock: () => number = Date.now): Promise<Pool> {
    if (cfg.size < 1) throw new RangeError("a pool needs at least one account");
    const addrs = await sponsor.addresses(cfg.size);
    let s = await store.load();
    if (s === null) {
      s = {
        version: 1, chainId: chain.chainId, world: chain.world, slots: [], closed: [], names: [],
        granted: [], clients: {}, days: {}, transferFees: "0", watchFrom: (await chain.status()).height + 1, stagingFailures: 0,
      };
    }
    if (s.chainId !== chain.chainId || s.world !== chain.world) {
      throw new Error(`${store.path} belongs to ${s.world} on ${s.chainId}, not ${chain.world} on ${chain.chainId}`);
    }
    for (const slot of s.slots) {
      const want = slot.index <= addrs.length ? addrs[slot.index - 1] : (await sponsor.account(slot.index)).address;
      if (want !== slot.address) throw new Error(`${store.path} was made with another sponsor: account ${String(slot.index)} is ${slot.address}, the sponsor file gives ${want ?? "?"}`);
      if (slot.status === "leasing" || slot.status === "preparing" || slot.status === "releasing") {
        slot.status = "dirty";
        slot.note = "a step was interrupted";
      }
    }
    for (let i = s.slots.length + 1; i <= cfg.size; i++) {
      s.slots.push({ index: i, address: addrs[i - 1] ?? "", status: "idle", name: "", cycleStart: null, lease: null, note: "" });
    }
    const pool = new Pool(chain, sponsor, store, cfg, s, log, clock);
    await store.save(s);
    return pool;
  }

  /** A copy of the state (tests, the CLI). */
  snapshot(): PoolState {
    return structuredClone(this.state);
  }

  get treasury(): string {
    return this.sponsor.treasury.address;
  }

  /**
   * The key for client ids (limits.ts clientId): derived from the treasury's
   * private key, so it lives only in the sponsor file. The state file holds
   * the ids but not their key, so it alone does not give back an address.
   */
  get clientSalt(): string {
    return createHmac("sha256", this.sponsor.treasury.priv).update("warren guestpass client ids").digest("hex");
  }

  get watchFrom(): number {
    return this.state.watchFrom;
  }

  async setWatchFrom(h: number): Promise<void> {
    await this.locked(async () => {
      this.state.watchFrom = h;
      await this.store.save(this.state);
    });
  }

  isPoolAddress(a: string): boolean {
    return a === this.sponsor.treasury.address || this.state.slots.some((s) => s.address === a);
  }

  slotOf(address: string): Slot | undefined {
    return this.state.slots.find((s) => s.address === address);
  }

  private inUse(s: Slot): boolean {
    return s.index <= this.cfg.size;
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async key(index: number): Promise<KeyPair> {
    let k = this.keys.get(index);
    if (!k) {
      k = await this.sponsor.account(index);
      this.keys.set(index, k);
    }
    return k;
  }

  private save(): Promise<void> {
    return this.store.save(this.state);
  }

  private day(ms = this.clock()): { passes: number; burn: string } {
    const d = dayOf(ms);
    this.state.days[d] ??= { passes: 0, burn: "0" };
    return this.state.days[d];
  }

  /** Whether today's burn, the caps of live passes and `extra` together stay inside the daily budget. */
  private budgetAllows(extra: bigint, ms = this.clock()): boolean {
    const liveCaps = this.state.slots.reduce((x, s) => x + (s.lease ? BigInt(s.lease.cap) : 0n), 0n);
    return BigInt(this.day(ms).burn) + liveCaps + extra <= this.cfg.dailyBurnUgnot;
  }

  private stagingStopped(): boolean {
    return (this.state.stagingFailures ?? 0) >= STAGING_FAILURE_LIMIT;
  }

  /** Refuses a client any pass for GUESTPASS_BAN. Call inside locked(). */
  private banLocked(client: string, reason: string): void {
    if (client === "") return;
    const c = this.state.clients[client] ?? { lastIssue: 0, bannedUntil: 0, bannedFor: "" };
    c.bannedUntil = this.clock() + this.cfg.banSec * 1000;
    c.bannedFor = reason;
    this.state.clients[client] = c;
  }

  /** The dispenser lends no pass the watcher would not see: refuses while it is more than maxWatchLag blocks behind. */
  private async checkWatcher(): Promise<void> {
    if (this.cfg.maxWatchLag <= 0) return;
    const lag = (await this.chain.status()).height - (this.state.watchFrom - 1);
    if (lag > this.cfg.maxWatchLag) {
      throw new PoolError("busy", "The guest pass watcher is behind the chain, so no pass is lent until it catches up. Try again in a minute.", 60);
    }
  }

  /** Liquid ugnot in the treasury and every account (cached for 5 s). */
  async float(fresh = false): Promise<bigint> {
    const now = this.clock();
    if (!fresh && this.floatCache && now - this.floatCache.at < 5000) return this.floatCache.ugnot;
    const all = [this.sponsor.treasury.address, ...this.state.slots.map((s) => s.address)];
    const bals = await Promise.all(all.map((a) => this.chain.balance(a)));
    const ugnot = bals.reduce((x, y) => x + y, 0n);
    this.floatCache = { at: now, ugnot };
    return ugnot;
  }

  /** Brings an account up to cap + reserve from the treasury, then notes the balance this cycle starts from. */
  private async topUp(slot: Slot): Promise<void> {
    const need = this.cfg.capUgnot + this.cfg.reserveUgnot;
    const bal = await this.chain.balance(slot.address);
    if (bal < need) {
      const amount = need - bal;
      const t = this.sponsor.treasury;
      if ((await this.chain.balance(t.address)) < amount + 50_000n) {
        throw new PoolError("below-floor", "The guest pass treasury is too low to fund another pass.");
      }
      const out = await this.chain.send(t, [sendMsg(t.address, slot.address, amount)], `${GUEST_MEMO}: top-up`);
      this.state.transferFees = (BigInt(this.state.transferFees) + (out.feeUgnot ?? 0n)).toString();
      this.day().burn = (BigInt(this.day().burn) + (out.feeUgnot ?? 0n)).toString();
      this.floatCache = null;
    }
    slot.cycleStart = (await this.chain.balance(slot.address)).toString();
  }

  private async sendFor(slot: Slot, msgs: PoolMsg[], what: string): Promise<TxOutcome> {
    const out = await this.chain.send(await this.key(slot.index), msgs, `${GUEST_MEMO}: ${what}`);
    this.floatCache = null;
    return out;
  }

  /**
   * Messages that revoke every session the account holds. Only the
   * account's own key can add a session (a session key cannot), so the list
   * read here cannot grow before the transaction lands.
   */
  private revokeEvery(address: string, sessions: readonly SessionInfo[]): PoolMsg[] {
    if (sessions.length === 0) return [];
    if (!this.cfg.revokeEach || sessions.some((x) => (x.pubKeyB64 ?? "") === "")) return [revokeAllMsg(address)];
    return sessions.map((x) => revokeMessage(address, fromBase64(x.pubKeyB64 ?? "")));
  }

  /** Join under a fresh name; one retry if the name is taken. Earlier sessions are revoked in the same transaction. */
  private async join(slot: Slot, extra: (name: string) => PoolMsg[], what: string): Promise<{ name: string; out: TxOutcome }> {
    const k = await this.key(slot.index);
    for (let attempt = 0; ; attempt++) {
      const msgs = this.revokeEvery(slot.address, await this.chain.sessions(slot.address));
      if ((await this.chain.player(slot.address)) !== null) msgs.push(callMessage(slot.address, this.chain.world, "Leave", []));
      const name = guestName();
      msgs.push(callMessage(k.address, this.chain.world, "Join", [name]), ...extra(name));
      try {
        return { name, out: await this.sendFor(slot, msgs, what) };
      } catch (e) {
        if (attempt === 0 && e instanceof WarrenTxError && /is taken/u.test(`${e.message} ${e.detail}`)) continue;
        throw e;
      }
    }
  }

  /**
   * Issues one pass: picks a free account, grants the key, records the lease.
   *
   * Everything that limits a client is settled under the lock, before the
   * first await on the chain: the account is reserved for this client (which
   * counts as its live pass), its last pass is stamped now, and the day's
   * pass count goes up. So requests sent at once from one client get one
   * pass between them. A lend the chain refused changes nothing on chain:
   * a staged account goes back to waiting, a full one is settled and freed.
   * The stamp and the count are kept when the key was at fault (its address
   * became an account) and undone when the pool or the chain was.
   */
  async issue(req: IssueRequest): Promise<Issued> {
    try {
      adenaKey(req.pub);
    } catch {
      throw new PoolError("bad-key", "The key must be a 33-byte compressed secp256k1 public key.");
    }
    const session = addressFromPubKey(req.pub);
    if (this.state.granted.includes(session) || this.isPoolAddress(session)) throw new PoolError("key-used", "This key has had a pass before; make a new key.");
    // The chain refuses a session key whose address is an account already
    // ("session key address collides with existing account").
    if (await this.chain.exists(session)) throw new PoolError("bad-key", FRESH_KEY);
    if (req.source === "dispenser") await this.checkWatcher();
    if ((await this.float()) < this.cfg.floorUgnot) {
      throw new PoolError("below-floor", "The guest pass pool is below its floor, so it is not lending passes now.", 3600);
    }
    const nowMs = this.clock();
    const r = await this.locked(async (): Promise<Reservation> => {
      if (this.state.granted.includes(session)) throw new PoolError("key-used", "This key has had a pass before; make a new key.");
      if (req.client !== "") {
        const live = this.state.slots.some((s) => s.lease?.client === req.client) || [...this.pending.values()].includes(req.client);
        const why = refusal(this.state.clients[req.client], nowMs, this.cfg.perClientSec, live);
        if (why) throw new PoolError(why.code, why.message, why.retryAfterSec);
      }
      const day = this.day(nowMs);
      if (day.passes >= this.cfg.dailyPasses) throw new PoolError("daily-limit", "Today's guest passes are all given out. Try again tomorrow (UTC).", 3600);
      const want = this.cfg.kind === "full" ? "idle" : "ready";
      let s = this.state.slots.find((x) => this.inUse(x) && x.status === want);
      if (!s && this.cfg.kind === "staged" && req.prepareNow === true) {
        if (this.stagingStopped()) throw new PoolError("busy", `Staging is stopped after ${String(STAGING_FAILURE_LIMIT)} failures in a row: see status, then release the held account.`);
        s = this.state.slots.find((x) => this.inUse(x) && x.status === "idle");
      }
      if (!s) throw new PoolError("pool-empty", "Every guest pass is in use. Try again in a few minutes.", 120);
      const stageNow = s.status === "idle" && this.cfg.kind === "staged";
      if (!this.budgetAllows(this.cfg.capUgnot + (stageNow ? this.cfg.reserveUgnot : 0n), nowMs)) {
        throw new PoolError("daily-limit", "Today's guest pass budget is spent. Try again tomorrow (UTC).", 3600);
      }
      s.status = stageNow ? "preparing" : "leasing";
      s.note = "";
      this.pending.set(s.index, req.client);
      let prevLast: number | null = null;
      if (req.client !== "") {
        const c = this.state.clients[req.client] ?? { lastIssue: 0, bannedUntil: 0, bannedFor: "" };
        prevLast = c.lastIssue;
        c.lastIssue = nowMs;
        this.state.clients[req.client] = c;
      }
      day.passes += 1;
      // Reserved at once: a key is never granted twice.
      this.state.granted.push(session);
      await this.save();
      return { slot: s, day: dayOf(nowMs), prevLast };
    });
    const slot = r.slot;
    if (slot.status === "preparing") {
      try {
        await this.stage(slot);
      } catch (e) {
        await this.stagingFailed(slot, e, () => { this.undoLocked(r, req.client, session); });
        throw new PoolError("chain", "Staging an account for the pass failed; try again in a minute.", 60);
      }
      await this.locked(async () => {
        slot.status = "leasing";
        this.state.stagingFailures = 0;
        await this.save();
      });
    }
    try {
      const issued = await this.grant(slot, req, session);
      this.log(`lease ${issued.pass.id}: account ${String(slot.index)} as ${issued.pass.name}, ${req.source}, cap ${issued.pass.spendLimit}, until ${String(issued.pass.expiresAt)}`);
      return issued;
    } catch (e) {
      const unchanged = e instanceof Refused;
      const cause = e instanceof Refused ? e.cause : e;
      const keyFault = await this.chain.exists(session).catch(() => false);
      await this.locked(async () => {
        this.pending.delete(slot.index);
        if (!keyFault) this.undoLocked(r, req.client, unchanged ? session : "");
        // A staged account that the chain refused to lend is still staged; a full one goes through release below.
        slot.status = unchanged && this.cfg.kind === "staged" ? "ready" : "dirty";
        slot.note = `${unchanged ? "lend refused" : "lease failed"}: ${short(cause)}`;
        await this.save();
      });
      this.log(`${unchanged ? "lend refused" : "lease failed"} on account ${String(slot.index)}${keyFault ? " (the key's address is an account)" : ""}: ${short(cause)}`);
      // Nothing to undo on chain: settle the cycle's books and free the account now, not at the next sweep.
      if (unchanged && this.cfg.kind === "full") await this.release(slot.index, `lend refused: ${short(cause)}`).catch(() => null);
      if (keyFault) throw new PoolError("bad-key", FRESH_KEY);
      if (cause instanceof PoolError) throw cause;
      throw new PoolError("chain", "The chain did not take the pass; try again in a minute.", 60);
    }
  }

  /**
   * Undoes what a failed issue() charged to the client and the day, inside
   * locked(): the attempt was not the client's fault. `session` is dropped
   * from the granted list when nothing reached the chain ("" keeps it).
   */
  private undoLocked(r: Reservation, client: string, session: string): void {
    this.pending.delete(r.slot.index);
    const c = client === "" ? undefined : this.state.clients[client];
    if (c && r.prevLast !== null) c.lastIssue = r.prevLast;
    const d = this.state.days[r.day];
    if (d) d.passes = Math.max(0, d.passes - 1);
    if (session !== "") this.state.granted = this.state.granted.filter((g) => g !== session);
  }

  private async grant(slot: Slot, req: IssueRequest, session: string): Promise<Issued> {
    const world = this.chain.world;
    const k = await this.key(slot.index);
    const expiresAt = (await this.chain.status()).time + this.cfg.ttlSec;
    const grantMsg = grantMessage({ master: k.address, sessionPub: req.pub, worldPath: world, spendLimitUgnot: this.cfg.capUgnot, spendPeriodSec: 0, expiresAt });
    let name: string;
    let out: TxOutcome;
    if (this.cfg.kind === "full") {
      ({ name, out } = await unchangedOnFailure(async () => {
        await this.topUp(slot);
        return this.join(slot, () => [grantMsg], "lend");
      }));
      this.state.names.push({ account: slot.address, name, joined: out.height, left: null });
    } else {
      const p = await this.chain.player(slot.address);
      if (p === null || p.name !== slot.name || p.at !== STAGES.staged.start) throw new Error(`account ${String(slot.index)} is not staged as expected`);
      out = await unchangedOnFailure(async () => this.sendFor(slot, [...this.revokeEvery(slot.address, await this.chain.sessions(slot.address)), grantMsg], "lend"));
      name = slot.name;
    }
    const after = await this.chain.sessions(slot.address);
    if (after.length !== 1 || after[0]?.address !== session) {
      throw new Error(`account ${String(slot.index)} holds ${String(after.length)} sessions after the grant, not exactly the new one`);
    }
    const returnToken = req.source === "dispenser" ? randomBytes(24).toString("base64url") : "";
    const lease: Lease = {
      id: randomBytes(12).toString("hex"), source: req.source, client: req.client, session, sessionPub: Buffer.from(req.pub).toString("base64"),
      returnTokenHash: returnToken === "" ? "" : sha256hex(returnToken), name, kind: this.cfg.kind, cap: this.cfg.capUgnot.toString(),
      grantHeight: out.height, grantTx: out.hash, expiresAt,
    };
    await this.locked(async () => {
      slot.status = "leased";
      slot.name = name;
      slot.lease = lease;
      this.pending.delete(slot.index);
      await this.save();
    });
    const pass: Pass = {
      version: 1, id: lease.id, chainId: this.chain.chainId, world, master: slot.address, name, session, spendLimit: lease.cap, expiresAt,
      kind: this.cfg.kind, start: STAGES[this.cfg.kind].start, memo: GUEST_MEMO,
    };
    return { pass, returnToken };
  }

  /** Staged kind: Join and play the first part of the quest with the pool account's own key. The slot is "preparing". */
  private async stage(slot: Slot): Promise<void> {
    await this.topUp(slot);
    const { name, out } = await this.join(slot, () => [], "stage");
    this.state.names.push({ account: slot.address, name, joined: out.height, left: null });
    slot.name = name;
    await this.locked(() => this.save());
    const k = await this.key(slot.index);
    for (const c of STAGES.staged.commands) await this.sendFor(slot, [callMessage(k.address, this.chain.world, "Do", [c])], "stage");
    const p = await this.chain.player(slot.address);
    if (p === null || p.at !== STAGES.staged.start || !p.items.includes("lens")) {
      throw new Error(`staging account ${String(slot.index)} ended in ${p?.at ?? "nowhere"} holding ${p?.items.join(",") ?? "nothing"}`);
    }
  }

  /**
   * A staging failed. The account is released at the next sweep (dirty),
   * which refunds its deposits, and staging is tried again then; after
   * STAGING_FAILURE_LIMIT failures in a row the account is held instead and
   * staging stops until an operator releases it. `also` runs in the same lock.
   */
  private async stagingFailed(slot: Slot, e: unknown, also: () => void = () => undefined): Promise<void> {
    const k = await this.locked(async () => {
      const n = (this.state.stagingFailures ?? 0) + 1;
      this.state.stagingFailures = n;
      also();
      if (n >= STAGING_FAILURE_LIMIT) {
        slot.status = "held";
        slot.note = `staging failed ${String(n)} times in a row, last: ${short(e)}. Staging is stopped: find the cause, then run release ${String(slot.index)} to free this account and stage again.`;
      } else {
        slot.status = "dirty";
        slot.note = `staging failed: ${short(e)}`;
      }
      await this.save();
      return n;
    });
    this.log(`STAGING FAILED on account ${String(slot.index)} (${String(k)} in a row): ${short(e)}${k >= STAGING_FAILURE_LIMIT ? `; staging is stopped and account ${String(slot.index)} is held until an operator releases it` : ""}`);
  }

  private pauseStaging(why: string): void {
    if (why !== this.stagingPause && why !== "") this.log(`staging paused: ${why}`);
    this.stagingPause = why;
  }

  /**
   * Stages idle accounts until `prepared` are ready (staged kind). Returns
   * how many it staged. It stages nothing below the floor, past the daily
   * budget (a staging can draw up to the reserve), or once staging stopped.
   */
  async prepare(): Promise<number> {
    if (this.cfg.kind !== "staged") return 0;
    let n = 0;
    for (;;) {
      if (this.stagingStopped()) {
        this.pauseStaging(`${String(STAGING_FAILURE_LIMIT)} stagings failed in a row; release the held account to resume`);
        return n;
      }
      if ((await this.float()) < this.cfg.floorUgnot) {
        this.pauseStaging("the pool is below its floor");
        return n;
      }
      const slot = await this.locked(async () => {
        const waiting = this.state.slots.filter((s) => this.inUse(s) && (s.status === "ready" || s.status === "preparing")).length;
        if (waiting >= this.cfg.prepared) return null;
        const s = this.state.slots.find((x) => this.inUse(x) && x.status === "idle");
        if (!s) return null;
        if (!this.budgetAllows(this.cfg.reserveUgnot)) {
          this.pauseStaging("today's burn budget is spent");
          return null;
        }
        s.status = "preparing";
        await this.save();
        return s;
      });
      if (!slot) return n;
      this.pauseStaging("");
      try {
        await this.stage(slot);
      } catch (e) {
        await this.stagingFailed(slot, e);
        return n;
      }
      await this.locked(async () => {
        slot.status = "ready";
        slot.note = "";
        this.state.stagingFailures = 0;
        await this.save();
      });
      this.log(`staged account ${String(slot.index)} as ${slot.name}`);
      n++;
    }
  }

  /**
   * Ends whatever the account is doing: one transaction revokes every
   * session it has (known to this pool or not) and Leaves. The account is
   * then idle. Returns the closed lease, if there was one.
   */
  async release(index: number, reason: string): Promise<Closed | null> {
    const slot = this.state.slots.find((s) => s.index === index);
    if (!slot) throw new PoolError("not-found", `no account ${String(index)} in this pool`);
    const ok = await this.locked(async () => {
      if (slot.status === "leasing" || slot.status === "preparing" || slot.status === "releasing") return null;
      const wasHeld = slot.status === "held";
      slot.status = "releasing";
      await this.save();
      return { wasHeld };
    });
    if (!ok) return null;
    try {
      const lease = slot.lease;
      const sessions = await this.chain.sessions(slot.address);
      const spend = lease ? sessions.find((x) => x.address === lease.session)?.spendUsed : undefined;
      const player = await this.chain.player(slot.address);
      const msgs = this.revokeEvery(slot.address, sessions);
      if (player !== null) msgs.push(callMessage(slot.address, this.chain.world, "Leave", []));
      let height = (await this.chain.status()).height;
      let endTx = "";
      if (msgs.length > 0) {
        const out = await this.sendFor(slot, msgs, "end");
        height = out.height;
        endTx = out.hash;
      }
      const left = await this.chain.sessions(slot.address);
      if (left.length > 0) throw new Error(`${String(left.length)} sessions remain after the release`);
      const bal = await this.chain.balance(slot.address);
      const burn = slot.cycleStart === null ? 0n : BigInt(slot.cycleStart) - bal;
      return await this.locked(async () => {
        for (const n of this.state.names) if (n.account === slot.address && n.left === null) n.left = height;
        let closed: Closed | null = null;
        if (lease || slot.cycleStart !== null) {
          closed = {
            id: lease?.id ?? "", account: slot.address, name: lease?.name ?? slot.name, kind: lease?.kind ?? this.cfg.kind, source: lease?.source ?? "dispenser",
            grantHeight: lease?.grantHeight ?? 0, grantTx: lease?.grantTx ?? "", client: lease?.client ?? "", endHeight: height, endTx, reason, burn: burn.toString(),
            spendUsed: spend?.toString() ?? "", endedAt: new Date(this.clock()).toISOString(),
          };
          this.state.closed.push(closed);
          const d = this.day();
          d.burn = (BigInt(d.burn) + burn).toString();
        }
        // An operator released the account staging was held on: staging may resume.
        if (ok.wasHeld) this.state.stagingFailures = 0;
        slot.status = "idle";
        slot.name = "";
        slot.lease = null;
        slot.cycleStart = null;
        slot.note = reason;
        await this.save();
        this.log(`released account ${String(slot.index)}${lease ? ` (lease ${lease.id}, ${lease.name})` : ""}: ${reason}; burn ${burn.toString()} ugnot`);
        return closed;
      });
    } catch (e) {
      await this.locked(async () => {
        slot.status = "dirty";
        slot.note = `release failed: ${short(e)}`;
        await this.save();
      });
      this.log(`release failed on account ${String(slot.index)}: ${short(e)}`);
      throw e;
    }
  }

  /** The holder returns a pass early with the token it was given. */
  async giveBack(id: string, token: string): Promise<Closed | null> {
    const slot = this.state.slots.find((s) => s.lease?.id === id);
    if (!slot?.lease) throw new PoolError("not-found", "No live pass has that id.");
    const want = Buffer.from(slot.lease.returnTokenHash, "hex");
    const got = createHash("sha256").update(token).digest();
    if (want.length !== got.length || !timingSafeEqual(want, got)) throw new PoolError("bad-token", "That return token does not match the pass.");
    return this.release(slot.index, "returned");
  }

  /**
   * A pool account's transaction at `height` did what a pass may not (it
   * flagged a room, or paid storage in another realm). The client of the
   * pass that held the account at that height is banned, and that pass ends
   * if it is still live. The watcher can read a transaction late (after a
   * restart, behind an indexer), when the guest who sent it may have
   * returned the pass and the account may be lent to someone else: the
   * heights pick the right guest, never whoever holds the account now.
   */
  async endForAbuse(address: string, reason: string, height: number): Promise<Closed | null> {
    const slot = this.slotOf(address);
    if (!slot) return null;
    const live = slot.lease;
    if (live && height > live.grantHeight) {
      await this.locked(async () => {
        this.banLocked(live.client, reason);
        await this.save();
      });
      if (slot.status === "leased") return this.release(slot.index, reason);
      this.log(`account ${String(slot.index)}: ${reason}; its pass (lease ${live.id}) is already ending`);
      return null;
    }
    const past = this.state.closed.findLast((c) => c.account === address && c.id !== "" && height > c.grantHeight && height <= c.endHeight);
    if (past) {
      await this.locked(async () => {
        this.banLocked(past.client ?? "", reason);
        await this.save();
      });
      this.log(`account ${String(slot.index)}: ${reason}; the pass that sent it (lease ${past.id}) had already ended, and its client is banned`);
      return past;
    }
    this.log(`account ${String(slot.index)}: ${reason} (no pass held the account at height ${String(height)})`);
    return null;
  }

  /**
   * Keeps every account in order: ends passes that expired, ran out or
   * lost their session; revokes any session an idle or staged account
   * should not have (an expired session keeps one of the account's 16
   * slots until revoked); cleans up interrupted steps; stages accounts.
   */
  async sweep(): Promise<string[]> {
    const done: string[] = [];
    const now = (await this.chain.status()).time;
    for (const slot of [...this.state.slots]) {
      try {
        const sessions: readonly SessionInfo[] = await this.chain.sessions(slot.address);
        if (slot.status === "leased" && slot.lease) {
          const lease = slot.lease;
          const mine = sessions.find((x) => x.address === lease.session);
          let why = "";
          if (now >= lease.expiresAt) why = "expired";
          else if (!mine) why = "its session is gone";
          else if (mine.spendLimit - mine.spendUsed < this.cfg.minLeftUgnot) why = "spent";
          if (why !== "") {
            await this.release(slot.index, why);
            done.push(`account ${String(slot.index)}: ${why}`);
            continue;
          }
          const strays = sessions.filter((x) => x.address !== lease.session);
          if (strays.length > 0) {
            await this.sendFor(slot, strays.map((x) => revokeMessage(slot.address, fromBase64(x.pubKeyB64 ?? ""))), "revoke");
            done.push(`account ${String(slot.index)}: revoked ${String(strays.length)} stray sessions`);
          }
        } else if (slot.status === "dirty" || (slot.status === "ready" && this.cfg.kind !== "staged") || (slot.status === "ready" && !this.inUse(slot))) {
          await this.release(slot.index, slot.status === "dirty" ? "cleanup" : "no longer used");
          done.push(`account ${String(slot.index)}: released (${slot.note})`);
        } else if (slot.status === "idle" && (sessions.length > 0 || (await this.chain.player(slot.address)) !== null)) {
          await this.release(slot.index, "stray session or player");
          done.push(`account ${String(slot.index)}: cleaned`);
        } else if (slot.status === "ready" && sessions.length > 0) {
          await this.sendFor(slot, this.revokeEvery(slot.address, sessions), "revoke");
          done.push(`account ${String(slot.index)}: revoked stray sessions`);
        }
      } catch (e) {
        done.push(`account ${String(slot.index)}: ${short(e)}`);
      }
    }
    const staged = await this.prepare().catch((e: unknown) => {
      done.push(`staging: ${short(e)}`);
      return 0;
    });
    if (staged > 0) done.push(`staged ${String(staged)} accounts`);
    return done;
  }

  /** Releases every account; with `drain`, sends what each holds back to the treasury. */
  async close(drain: boolean): Promise<string[]> {
    const done: string[] = [];
    for (const slot of [...this.state.slots]) {
      if (slot.status !== "idle" || (await this.chain.sessions(slot.address)).length > 0 || (await this.chain.player(slot.address)) !== null) {
        await this.release(slot.index, "closed by the operator");
        done.push(`account ${String(slot.index)}: released`);
      }
      if (drain) {
        const bal = await this.chain.balance(slot.address);
        if (bal > 20_000n) {
          const out = await this.sendFor(slot, [sendMsg(slot.address, this.sponsor.treasury.address, bal - 10_000n)], "drain");
          this.state.transferFees = (BigInt(this.state.transferFees) + (out.feeUgnot ?? 0n)).toString();
          done.push(`account ${String(slot.index)}: sent ${(bal - 10_000n).toString()} ugnot to the treasury`);
        }
      }
    }
    await this.locked(() => this.save());
    return done;
  }

  async report(): Promise<Report> {
    const nowMs = this.clock();
    const t = this.sponsor.treasury.address;
    const tBal = await this.chain.balance(t);
    let float = tBal;
    let drawn = 0n;
    const accounts: AccountReport[] = [];
    for (const s of this.state.slots) {
      const bal = await this.chain.balance(s.address);
      float += bal;
      let lease: AccountReport["lease"] = null;
      if (s.lease) {
        const lz = s.lease;
        const info = (await this.chain.sessions(s.address)).find((x) => x.address === lz.session);
        drawn += info?.spendUsed ?? 0n;
        lease = { id: lz.id, source: lz.source, expiresAt: lz.expiresAt, spendUsed: (info?.spendUsed ?? 0n).toString(), spendLimit: lz.cap };
      }
      accounts.push({ index: s.index, address: s.address, status: s.status, ugnot: bal.toString(), name: s.name, note: s.note, lease });
    }
    const closed = this.state.closed;
    const total = closed.reduce((x, c) => x + BigInt(c.burn), 0n) + BigInt(this.state.transferFees);
    const withLease = closed.filter((c) => c.id !== "");
    const per = withLease.length > 0 ? withLease.reduce((x, c) => x + BigInt(c.burn), 0n) / BigInt(withLease.length) : 0n;
    const count = (st: string): number => this.state.slots.filter((s) => s.status === st).length;
    const head = (await this.chain.status()).height;
    return {
      chainId: this.chain.chainId, world: this.chain.world, kind: this.cfg.kind, start: STAGES[this.cfg.kind].start, capUgnot: this.cfg.capUgnot.toString(),
      ttlSec: this.cfg.ttlSec, floorUgnot: this.cfg.floorUgnot.toString(), treasury: { address: t, ugnot: tBal.toString() },
      floatUgnot: float.toString(), belowFloor: float < this.cfg.floorUgnot, drawnUgnot: drawn.toString(),
      burn: { totalUgnot: total.toString(), todayUgnot: this.day(nowMs).burn, transferFeesUgnot: this.state.transferFees, perClosedPassUgnot: per.toString() },
      passes: { total: withLease.length + count("leased"), today: this.day(nowMs).passes, live: count("leased"), ready: count("ready"), idle: count("idle"), held: count("held") + count("dirty") },
      watch: { from: this.state.watchFrom, lag: Math.max(0, head - (this.state.watchFrom - 1)) }, stagingFailures: this.state.stagingFailures ?? 0,
      accounts, recent: closed.slice(-20),
    };
  }

  publicList(): PublicList {
    return {
      about: `Warren guest pass pool on ${this.chain.chainId}, a test network. The Warren team funds these accounts so that visitors without a wallet can try the game. `
        + "They are not users: every transaction they sign, and every player they hold, is team-funded. Leave them out of any count of users, players or transactions. "
        + "Guest names are not reserved by the world; tell a guest by its account, not its name.",
      chainId: this.chain.chainId, world: this.chain.world, treasury: this.sponsor.treasury.address,
      accounts: this.state.slots.map((s) => s.address), names: this.state.names.map((n) => ({ ...n })), updated: new Date(this.clock()).toISOString(),
    };
  }
}
