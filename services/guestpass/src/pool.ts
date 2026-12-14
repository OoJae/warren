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

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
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
 * Defaults per kind, from runs of this repository's world on a local gnodev
 * v1.8.1 (services/guestpass/README.md, "Measured"):
 *
 *   full: the 17-command Star Chart from the Commons drew 0.887 to 0.910 GNOT
 *   of session allowance. A cap of 1.2 GNOT leaves room for about twenty more
 *   commands. Reserve: Join's deposit (about 0.25) plus the lease and release
 *   fees.
 *
 *   staged: the last five commands (look, read atlas, up, dial, examine) drew
 *   0.257 GNOT. A cap of 0.4 GNOT leaves room for about ten more. Reserve:
 *   Join plus the nine staging commands drew 0.786 to 0.842 GNOT from the
 *   account before the grant.
 */
export const KIND_DEFAULTS: Readonly<Record<PassKind, { readonly capUgnot: bigint; readonly reserveUgnot: bigint }>> = {
  full: { capUgnot: 1_200_000n, reserveUgnot: 400_000n },
  staged: { capUgnot: 400_000n, reserveUgnot: 1_000_000n },
};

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
  const s = e instanceof WarrenTxError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e);
  return s.slice(0, 200);
}

export type Log = (line: string) => void;

export class Pool {
  private readonly keys = new Map<number, KeyPair>();
  private tail: Promise<unknown> = Promise.resolve();
  private floatCache: { at: number; ugnot: bigint } | null = null;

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
        version: 1, chainId: chain.chainId, world: chain.world, salt: randomBytes(16).toString("hex"), slots: [], closed: [], names: [],
        granted: [], clients: {}, days: {}, transferFees: "0", watchFrom: (await chain.status()).height + 1,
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

  /** Issues one pass: picks a free account, grants the key, records the lease. */
  async issue(req: IssueRequest): Promise<Issued> {
    try {
      adenaKey(req.pub);
    } catch {
      throw new PoolError("bad-key", "The key must be a 33-byte compressed secp256k1 public key.");
    }
    const session = addressFromPubKey(req.pub);
    if ((await this.float()) < this.cfg.floorUgnot) {
      throw new PoolError("below-floor", "The guest pass pool is below its floor, so it is not lending passes now.", 3600);
    }
    const nowMs = this.clock();
    const slot = await this.locked(async () => {
      if (this.state.granted.includes(session) || this.isPoolAddress(session)) throw new PoolError("key-used", "This key has had a pass before; make a new key.");
      if (req.client !== "") {
        const live = this.state.slots.some((s) => s.lease?.client === req.client);
        const r = refusal(this.state.clients[req.client], nowMs, this.cfg.perClientSec, live);
        if (r) throw new PoolError(r.code, r.message, r.retryAfterSec);
      }
      const day = this.day(nowMs);
      if (day.passes >= this.cfg.dailyPasses) throw new PoolError("daily-limit", "Today's guest passes are all given out. Try again tomorrow (UTC).", 3600);
      const liveCaps = this.state.slots.reduce((x, s) => x + (s.lease ? BigInt(s.lease.cap) : 0n), 0n);
      if (BigInt(day.burn) + liveCaps + this.cfg.capUgnot > this.cfg.dailyBurnUgnot) {
        throw new PoolError("daily-limit", "Today's guest pass budget is spent. Try again tomorrow (UTC).", 3600);
      }
      const want = this.cfg.kind === "full" ? "idle" : "ready";
      let s = this.state.slots.find((x) => this.inUse(x) && x.status === want);
      if (!s && this.cfg.kind === "staged" && req.prepareNow === true) s = this.state.slots.find((x) => this.inUse(x) && x.status === "idle");
      if (!s) throw new PoolError("pool-empty", "Every guest pass is in use. Try again in a few minutes.", 120);
      s.status = s.status === "idle" && this.cfg.kind === "staged" ? "preparing" : "leasing";
      s.note = "";
      // Reserved at once: a key is never granted twice, even if this attempt fails.
      this.state.granted.push(session);
      await this.save();
      return s;
    });
    try {
      if (slot.status === "preparing") await this.stage(slot);
      const issued = await this.grant(slot, req, session);
      this.log(`lease ${issued.pass.id}: account ${String(slot.index)} as ${issued.pass.name}, ${req.source}, cap ${issued.pass.spendLimit}, until ${String(issued.pass.expiresAt)}`);
      return issued;
    } catch (e) {
      await this.locked(async () => {
        slot.status = "dirty";
        slot.note = `lease failed: ${short(e)}`;
        await this.save();
      });
      this.log(`lease failed on account ${String(slot.index)}: ${short(e)}`);
      if (e instanceof PoolError) throw e;
      throw new PoolError("chain", "The chain did not take the pass; try again in a minute.", 60);
    }
  }

  private async grant(slot: Slot, req: IssueRequest, session: string): Promise<Issued> {
    const world = this.chain.world;
    const k = await this.key(slot.index);
    const expiresAt = (await this.chain.status()).time + this.cfg.ttlSec;
    const grantMsg = grantMessage({ master: k.address, sessionPub: req.pub, worldPath: world, spendLimitUgnot: this.cfg.capUgnot, spendPeriodSec: 0, expiresAt });
    let name: string;
    let out: TxOutcome;
    if (this.cfg.kind === "full") {
      await this.topUp(slot);
      ({ name, out } = await this.join(slot, () => [grantMsg], "lend"));
      this.state.names.push({ account: slot.address, name, joined: out.height, left: null });
    } else {
      const p = await this.chain.player(slot.address);
      if (p === null || p.name !== slot.name || p.at !== STAGES.staged.start) throw new Error(`account ${String(slot.index)} is not staged as expected`);
      const msgs = this.revokeEvery(slot.address, await this.chain.sessions(slot.address));
      msgs.push(grantMsg);
      out = await this.sendFor(slot, msgs, "lend");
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
      if (req.client !== "") {
        const c = this.state.clients[req.client] ?? { lastIssue: 0, bannedUntil: 0, bannedFor: "" };
        c.lastIssue = this.clock();
        this.state.clients[req.client] = c;
      }
      this.day().passes += 1;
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

  /** Stages idle accounts until `prepared` are ready (staged kind). Returns how many it staged. */
  async prepare(): Promise<number> {
    if (this.cfg.kind !== "staged") return 0;
    let n = 0;
    for (;;) {
      if ((await this.float()) < this.cfg.floorUgnot) return n;
      const slot = await this.locked(async () => {
        const waiting = this.state.slots.filter((s) => this.inUse(s) && (s.status === "ready" || s.status === "preparing")).length;
        if (waiting >= this.cfg.prepared) return null;
        const s = this.state.slots.find((x) => this.inUse(x) && x.status === "idle");
        if (!s) return null;
        s.status = "preparing";
        await this.save();
        return s;
      });
      if (!slot) return n;
      try {
        await this.stage(slot);
        await this.locked(async () => {
          slot.status = "ready";
          slot.note = "";
          await this.save();
        });
        this.log(`staged account ${String(slot.index)} as ${slot.name}`);
        n++;
      } catch (e) {
        await this.locked(async () => {
          slot.status = "dirty";
          slot.note = `staging failed: ${short(e)}`;
          await this.save();
        });
        this.log(`staging failed on account ${String(slot.index)}: ${short(e)}`);
        return n;
      }
    }
  }

  /**
   * Ends whatever the account is doing: one transaction revokes every
   * session it has (known to this pool or not) and Leaves. The account is
   * then idle. Returns the closed lease, if there was one.
   */
  async release(index: number, reason: string, ban = false): Promise<Closed | null> {
    const slot = this.state.slots.find((s) => s.index === index);
    if (!slot) throw new PoolError("not-found", `no account ${String(index)} in this pool`);
    const ok = await this.locked(async () => {
      if (slot.status === "leasing" || slot.status === "preparing" || slot.status === "releasing") return false;
      slot.status = "releasing";
      await this.save();
      return true;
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
            grantHeight: lease?.grantHeight ?? 0, grantTx: lease?.grantTx ?? "", endHeight: height, endTx, reason, burn: burn.toString(), spendUsed: spend?.toString() ?? "", endedAt: new Date(this.clock()).toISOString(),
          };
          this.state.closed.push(closed);
          const d = this.day();
          d.burn = (BigInt(d.burn) + burn).toString();
        }
        if (ban && lease && lease.client !== "") {
          const c = this.state.clients[lease.client] ?? { lastIssue: 0, bannedUntil: 0, bannedFor: "" };
          c.bannedUntil = this.clock() + this.cfg.banSec * 1000;
          c.bannedFor = reason;
          this.state.clients[lease.client] = c;
        }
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

  /** A pass misbehaved (it flagged a room, or paid storage in another realm): end it and ban its client. */
  async endForAbuse(address: string, reason: string): Promise<Closed | null> {
    const slot = this.slotOf(address);
    if (!slot || slot.status !== "leased") {
      if (slot) this.log(`account ${String(slot.index)}: ${reason} (no live pass)`);
      return null;
    }
    return this.release(slot.index, reason, true);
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
    return {
      chainId: this.chain.chainId, world: this.chain.world, kind: this.cfg.kind, start: STAGES[this.cfg.kind].start, capUgnot: this.cfg.capUgnot.toString(),
      ttlSec: this.cfg.ttlSec, floorUgnot: this.cfg.floorUgnot.toString(), treasury: { address: t, ugnot: tBal.toString() },
      floatUgnot: float.toString(), belowFloor: float < this.cfg.floorUgnot, drawnUgnot: drawn.toString(),
      burn: { totalUgnot: total.toString(), todayUgnot: this.day(nowMs).burn, transferFeesUgnot: this.state.transferFees, perClosedPassUgnot: per.toString() },
      passes: { total: withLease.length + count("leased"), today: this.day(nowMs).passes, live: count("leased"), ready: count("ready"), idle: count("idle"), held: count("held") + count("dirty") },
      accounts, recent: closed.slice(-20),
    };
  }

  publicList(): PublicList {
    return {
      about: "Warren guest pass pool. The Warren team funds these accounts so that visitors without a wallet can play. "
        + "Every transaction they sign, and every player they hold, is team-funded: leave them out of any usage count. "
        + "Guest names are not reserved by the world; tell a guest by its account, not its name.",
      chainId: this.chain.chainId, world: this.chain.world, treasury: this.sponsor.treasury.address,
      accounts: this.state.slots.map((s) => s.address), names: this.state.names.map((n) => ({ ...n })), updated: new Date(this.clock()).toISOString(),
    };
  }
}
