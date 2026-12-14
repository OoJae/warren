// The warden's reading of world traffic. Every transaction that calls the
// world is attributed to the room its command ran in, and each room keeps
// what its visitors paid for: gas, storage grown in the room's own realm,
// and commands that failed inside its code.
//
// Which room a command ran in comes from the world's own events, never from
// a room: Join ties an address to a player name, and every Enter moves that
// name (the threshold's path is the world's own). A command runs where its
// player stood, or, when it moved them, where it took them: the room whose
// describe func ran on arrival. A failed command keeps no events, so it
// counts against the room its player stood in, unless the VM's stack shows
// whose code failed: a panic in a room's code, or the world refusing what a
// room's code returned, counts against that room (a describe func runs on
// arrival, in the room the player was walking into).
//
// Storage is exact: the VM emits a StorageDepositEvent for every realm whose
// bytes grew in the message, charged to the message's caller. Growth in a
// room's realm during a command the room's owner did not sign is a visitor
// paying for the room's state: the siphon the README's Limits describe.

import { RoomBook, gnot, signer, worldEvents, type Tx } from "@warren/feed";
import { classify, type Failure, type FailureKind } from "./failures.ts";

export interface Thresholds {
  /** a room whose visitors paid (or were asked, and their cap refused) at least this much for its storage is a siphon */
  readonly siphon: { readonly minUgnot: number };
  /** a command is heavy at factor x the median command's gas, and at least minGas; minTxs heavy commands make a gas bomb */
  readonly gasBomb: { readonly factor: number; readonly minGas: number; readonly minTxs: number; readonly norm?: number };
  /**
   * panicky: at least minPanics of a room's commands panicked inside its
   * code, and at least minRate of them. broken: the same thresholds, met by
   * panics and rejections together (the world refused what the room's code
   * returned), in a room that is not panicky on its panics alone.
   */
  readonly panics: { readonly minPanics: number; readonly minRate: number };
  /**
   * Rooms (paths) whose rejected commands are by design: they count toward
   * no verdict, and the report shows them as rejections by design. Panics,
   * gas and storage there count as anywhere.
   */
  readonly demonstrations: readonly string[];
  /** a room is called stateless once at least minCommands visitor commands ran in it and none grew its storage */
  readonly stateless: { readonly minCommands: number };
  /** evidence items kept per finding */
  readonly evidence: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  siphon: { minUgnot: 100_000 },
  gasBomb: { factor: 3, minGas: 30_000_000, minTxs: 2 },
  panics: { minPanics: 3, minRate: 0.25 },
  // The Rogues' Gallery: each exhibit is a reply the world refuses, on
  // purpose. It is in the world's own namespace, where nobody else can
  // deploy, and a deployed realm's code cannot change.
  demonstrations: ["gno.land/r/nym-warren001/checks/v1"],
  stateless: { minCommands: 5 },
  evidence: 8,
};

/** With fewer successful commands than this, the median is not trusted and 10M gas is the norm. */
const MIN_NORM_SAMPLE = 10;
const FALLBACK_NORM = 10_000_000;

export interface Command {
  readonly hash: string;
  readonly height: number;
  readonly caller: string;
  readonly func: string;
  /** the player's command text: untrusted, shown escaped */
  readonly command: string;
  readonly gasUsed: number;
  readonly gasWanted: number;
  readonly failure: Failure | null;
  /** how the room was found: the player's place ("location"), an Enter ("moved"), the failure's stack ("trace") */
  readonly via: "location" | "moved" | "trace";
}

export interface StorageMove {
  readonly hash: string;
  readonly height: number;
  /** who paid (deposit) or was refunded (unlock) */
  readonly account: string;
  readonly realm: string;
  readonly bytes: number;
  readonly ugnot: number;
  readonly command: string;
  /** the account was the room's owner at the time */
  readonly owner: boolean;
}

interface RoomData {
  readonly path: string;
  readonly commands: Command[];
  /** growth of the room's realm (or a realm its command grew), charged in world calls */
  readonly grown: StorageMove[];
  /** deposits a visitor's cap refused: what the room tried to charge */
  readonly attempted: StorageMove[];
  /** freed bytes of the room's realm, refunded */
  readonly freed: StorageMove[];
}

export interface Totals {
  txs: number;
  commands: number;
  failed: number;
  unattributed: number;
  firstHeight: number;
  lastHeight: number;
}

export class Analyzer {
  readonly world: string;
  readonly book: RoomBook;
  private readonly rooms = new Map<string, RoomData>();
  /** address to player name, and name to room path, from the world's events */
  private readonly nameOf = new Map<string, string>();
  private readonly addrOf = new Map<string, string>();
  private readonly at = new Map<string, string>();
  readonly totals: Totals = { txs: 0, commands: 0, failed: 0, unattributed: 0, firstHeight: 0, lastHeight: 0 };

  constructor(world: string, book?: RoomBook) {
    this.world = world;
    this.book = book ?? new RoomBook(world);
  }

  private data(path: string): RoomData {
    let d = this.rooms.get(path);
    if (d === undefined) {
      this.book.ensure(path);
      d = { path, commands: [], grown: [], attempted: [], freed: [] };
      this.rooms.set(path, d);
    }
    return d;
  }

  /** The player name an address plays as, if known. */
  playerName(addr: string): string | undefined {
    return this.nameOf.get(addr);
  }

  private where(addr: string): string | undefined {
    const n = this.nameOf.get(addr);
    return n === undefined ? undefined : this.at.get(n);
  }

  /** Read one transaction. Transactions must come in chain order. */
  ingest(tx: Tx): void {
    const call = tx.msgs.find((m) => m.kind === "call" && m.pkgPath === this.world);
    const evs = worldEvents(tx, this.world);
    for (const e of evs) this.book.apply(e);
    // A deploy registers a room (its init calls RegisterRoom): that is all
    // it tells. Any other call outside the world may free a room's storage.
    if (call?.kind !== "call") {
      this.refunds(tx);
      return;
    }

    this.totals.txs++;
    if (this.totals.firstHeight === 0) this.totals.firstHeight = tx.height;
    this.totals.lastHeight = tx.height;
    const caller = call.caller;
    const before = this.where(caller);
    const isCommand = call.func === "Do" || call.func === "Join";

    // The world's record of players: names, places, departures.
    let moved: string | undefined;
    for (const e of evs) {
      switch (e.type) {
        case "Join":
          this.bind(caller, e.attrs.name);
          break;
        case "Enter":
          // In a player's own transaction an Enter names that player.
          if (isCommand && this.nameOf.get(caller) !== e.attrs.name) this.bind(caller, e.attrs.name);
          this.at.set(e.attrs.name, e.attrs.room);
          if (this.addrOf.get(e.attrs.name) === caller) moved = e.attrs.room;
          break;
        case "Leave": {
          this.at.delete(e.attrs.name);
          const a = this.addrOf.get(e.attrs.name);
          if (a !== undefined) this.nameOf.delete(a);
          this.addrOf.delete(e.attrs.name);
          break;
        }
        default:
          break;
      }
    }

    const failure = tx.success ? null : classify(tx, this.world);
    let room: string | undefined = moved ?? before;
    let via: Command["via"] = moved !== undefined ? "moved" : "location";
    const traced = failure === null ? undefined : this.failedIn(failure);
    if (traced !== undefined && traced !== room) {
      room = traced;
      via = "trace";
    } else if (room === undefined && failure?.realm !== undefined) {
      room = failure.realm;
      via = "trace";
    }
    const command = call.func === "Do" ? (call.args[0] ?? "") : call.func;

    if (isCommand) {
      this.totals.commands++;
      if (!tx.success) this.totals.failed++;
      if (room === undefined) this.totals.unattributed++;
      else
        this.data(room).commands.push({
          hash: tx.hash,
          height: tx.height,
          caller,
          func: call.func,
          command,
          gasUsed: tx.gasUsed,
          gasWanted: tx.gasWanted,
          failure,
          via,
        });
    }

    // What the cap refused: the room tried to store this much at the visitor's cost.
    if (failure?.kind === "deposit" && room !== undefined && room !== this.world) {
      const owner = this.book.get(room)?.owner === caller;
      this.data(room).attempted.push({
        hash: tx.hash, height: tx.height, account: caller, realm: room,
        bytes: failure.bytes ?? 0, ugnot: failure.ugnot ?? 0, command, owner,
      });
    }

    // Storage that moved in realms other than the world's.
    for (const e of tx.events) {
      if ((e.kind !== "deposit" && e.kind !== "unlock") || e.pkgPath === this.world) continue;
      // A room's own realm, or a realm the room's code called into (the
      // room is to blame), or, when the command's room is unknown, the
      // realm itself.
      const target = this.book.has(e.pkgPath) ? e.pkgPath : (room ?? e.pkgPath);
      if (target === this.world) continue;
      const owner = this.book.get(target)?.owner === caller;
      const move: StorageMove = {
        hash: tx.hash, height: tx.height, account: caller, realm: e.pkgPath,
        bytes: Math.abs(e.bytes), ugnot: e.ugnot, command, owner,
      };
      if (e.kind === "deposit") this.data(target).grown.push(move);
      else if (!e.withheld) this.data(target).freed.push(move);
    }
  }

  /**
   * The known room whose code the failure's stack shows failing: the realm
   * the world called into when it panicked, or the room the world named
   * when it refused what that room's code returned.
   */
  private failedIn(f: Failure): string | undefined {
    if (f.realm !== undefined && f.realm !== this.world && this.book.has(f.realm)) return f.realm;
    if (f.slug !== undefined) {
      const path = this.book.get(f.slug)?.path;
      if (path !== undefined && path !== this.world) return path;
    }
    return undefined;
  }

  /** Storage freed in a room's realm by a direct call to it: an owner's purge collects what visitors paid. */
  private refunds(tx: Tx): void {
    const who = signer(tx);
    for (const e of tx.events) {
      if (e.kind !== "unlock" || e.withheld || e.pkgPath === this.world || !this.book.has(e.pkgPath)) continue;
      this.data(e.pkgPath).freed.push({
        hash: tx.hash, height: tx.height, account: who, realm: e.pkgPath,
        bytes: Math.abs(e.bytes), ugnot: e.ugnot, command: "", owner: this.book.get(e.pkgPath)?.owner === who,
      });
    }
  }

  private bind(addr: string, name: string): void {
    const old = this.addrOf.get(name);
    if (old !== undefined && old !== addr) this.nameOf.delete(old);
    this.nameOf.set(addr, name);
    this.addrOf.set(name, addr);
  }

  /** The median gas of successful commands: what a command normally costs here. */
  norm(t: Thresholds = DEFAULT_THRESHOLDS): { gas: number; sample: number; fallback: boolean } {
    if (t.gasBomb.norm !== undefined) return { gas: t.gasBomb.norm, sample: 0, fallback: false };
    const gas: number[] = [];
    for (const d of this.rooms.values()) for (const c of d.commands) if (c.failure === null && c.func === "Do") gas.push(c.gasUsed);
    if (gas.length < MIN_NORM_SAMPLE) return { gas: FALLBACK_NORM, sample: gas.length, fallback: true };
    return { gas: median(gas), sample: gas.length, fallback: false };
  }

  report(t: Thresholds = DEFAULT_THRESHOLDS): Analysis {
    const norm = this.norm(t);
    const heavyAt = Math.max(Math.round(norm.gas * t.gasBomb.factor), t.gasBomb.minGas);
    const rooms: RoomFindings[] = [];
    // every room: the ones with traffic, and the ones the world knows of that had none
    for (const d of this.rooms.values()) rooms.push(this.findings(d, t, heavyAt, norm.gas));
    for (const r of this.book.all()) {
      // the threshold is built in: not worth a row where the world never ran
      if (r.path === this.world && this.totals.txs === 0) continue;
      if (!this.rooms.has(r.path)) rooms.push(this.findings({ path: r.path, commands: [], grown: [], attempted: [], freed: [] }, t, heavyAt, norm.gas));
    }
    rooms.sort((a, b) => Number(b.flagged) - Number(a.flagged) || b.commands - a.commands || a.path.localeCompare(b.path));
    return { totals: { ...this.totals }, norm, heavyAt, thresholds: t, rooms };
  }

  private findings(d: RoomData, t: Thresholds, heavyAt: number, normGas: number): RoomFindings {
    const info = this.book.ensure(d.path);
    const n = t.evidence;
    const visitors = new Set(d.commands.map((c) => c.caller));
    const failures: Record<FailureKind, number> = { panic: 0, rejected: 0, deposit: 0, gas: 0, refused: 0, other: 0 };
    for (const c of d.commands) if (c.failure) failures[c.failure.kind]++;
    const gas = d.commands.filter((c) => c.failure === null).map((c) => c.gasUsed);

    const heavy = d.commands.filter((c) => c.gasUsed >= heavyAt || c.failure?.kind === "gas");
    const panics = d.commands.filter((c) => c.failure?.kind === "panic");
    const rejections = d.commands.filter((c) => c.failure?.kind === "rejected");
    const demonstration = t.demonstrations.includes(d.path);
    // what counts toward a verdict: rejections by design do not
    const counted = demonstration ? 0 : rejections.length;
    const visitorGrowth = d.grown.filter((m) => !m.owner);
    const attempts = d.attempted.filter((m) => !m.owner);
    const charged = sum(visitorGrowth);
    const tried = sum(attempts);
    const payers = new Map<string, { bytes: number; ugnot: number; txs: number }>();
    for (const m of visitorGrowth) {
      const p = payers.get(m.account) ?? { bytes: 0, ugnot: 0, txs: 0 };
      p.bytes += m.bytes;
      p.ugnot += m.ugnot;
      p.txs++;
      payers.set(m.account, p);
    }
    const visitorCommands = d.commands.filter((c) => c.caller !== info.owner).length;

    const verdicts: Verdict[] = [];
    if (charged.ugnot >= t.siphon.minUgnot || tried.ugnot >= t.siphon.minUgnot) verdicts.push("siphon");
    if (heavy.length >= t.gasBomb.minTxs) verdicts.push("gas-bomb");
    const crosses = (k: number): boolean => k >= t.panics.minPanics && k / Math.max(1, d.commands.length) >= t.panics.minRate;
    if (crosses(panics.length)) verdicts.push("panicky");
    else if (counted > 0 && crosses(panics.length + counted)) verdicts.push("broken");
    const flagged = verdicts.length > 0;
    let storage: StorageVerdict;
    if (d.path === this.world || info.hasCode === false) storage = "no-code";
    else if (charged.bytes > 0 || tried.bytes > 0) storage = "stateful";
    else if (visitorCommands >= t.stateless.minCommands) storage = "stateless";
    else storage = "unobserved";

    const recent = <T>(xs: readonly T[]): T[] => xs.slice(-n);
    return {
      path: d.path,
      slug: info.slug,
      title: info.title,
      owner: info.owner,
      listed: info.listed,
      hasCode: info.hasCode ?? null,
      commands: d.commands.length,
      visitorCommands,
      visitors: visitors.size,
      failures,
      gas: {
        median: gas.length ? median(gas) : 0,
        max: Math.max(0, ...d.commands.map((c) => c.gasUsed)),
        ratio: gas.length ? Math.round((median(gas) / normGas) * 100) / 100 : 0,
      },
      heavy: [...heavy].sort((a, b) => b.gasUsed - a.gasUsed).slice(0, n),
      heavyCount: heavy.length,
      panics: recent(panics),
      panicCount: panics.length,
      rejections: recent(rejections),
      rejectedCount: rejections.length,
      demonstration,
      charged: { ...charged, txs: visitorGrowth.length },
      attempted: { ...tried, txs: attempts.length },
      ownerGrowth: { ...sum(d.grown.filter((m) => m.owner)), txs: d.grown.filter((m) => m.owner).length },
      freed: { ...sum(d.freed), txs: d.freed.length },
      payers: [...payers.entries()].map(([account, p]) => ({ account, name: this.nameOf.get(account) ?? "", ...p })).sort((a, b) => b.ugnot - a.ugnot),
      growthEvidence: recent(visitorGrowth),
      attemptEvidence: recent(attempts),
      freedEvidence: recent(d.freed),
      verdicts,
      storage,
      flagged,
    };
  }
}

function sum(ms: readonly StorageMove[]): { bytes: number; ugnot: number } {
  let bytes = 0;
  let ugnot = 0;
  for (const m of ms) {
    bytes += m.bytes;
    ugnot += m.ugnot;
  }
  return { bytes, ugnot };
}

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? 0) : Math.round(((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2);
}

export type Verdict = "siphon" | "gas-bomb" | "panicky" | "broken";
/** stateless: visitors' commands never grew the room's storage; stateful: some did; no-code: nothing of the room's runs */
export type StorageVerdict = "stateless" | "stateful" | "no-code" | "unobserved";

export interface RoomFindings {
  readonly path: string;
  readonly slug: string;
  readonly title: string;
  readonly owner: string;
  readonly listed: boolean;
  readonly hasCode: boolean | null;
  readonly commands: number;
  readonly visitorCommands: number;
  readonly visitors: number;
  readonly failures: Readonly<Record<FailureKind, number>>;
  readonly gas: { readonly median: number; readonly max: number; readonly ratio: number };
  readonly heavy: readonly Command[];
  readonly heavyCount: number;
  readonly panics: readonly Command[];
  readonly panicCount: number;
  /** commands the world rejected: it refused what the room's code returned */
  readonly rejections: readonly Command[];
  readonly rejectedCount: number;
  /** the room is one of the thresholds' demonstrations: its rejections are by design and count toward no verdict */
  readonly demonstration: boolean;
  readonly charged: { readonly bytes: number; readonly ugnot: number; readonly txs: number };
  readonly attempted: { readonly bytes: number; readonly ugnot: number; readonly txs: number };
  readonly ownerGrowth: { readonly bytes: number; readonly ugnot: number; readonly txs: number };
  readonly freed: { readonly bytes: number; readonly ugnot: number; readonly txs: number };
  readonly payers: readonly { readonly account: string; readonly name: string; readonly bytes: number; readonly ugnot: number; readonly txs: number }[];
  readonly growthEvidence: readonly StorageMove[];
  readonly attemptEvidence: readonly StorageMove[];
  readonly freedEvidence: readonly StorageMove[];
  readonly verdicts: readonly Verdict[];
  readonly storage: StorageVerdict;
  readonly flagged: boolean;
}

export interface Analysis {
  readonly totals: Totals;
  readonly norm: { readonly gas: number; readonly sample: number; readonly fallback: boolean };
  /** a command at or above this gas is heavy */
  readonly heavyAt: number;
  readonly thresholds: Thresholds;
  readonly rooms: readonly RoomFindings[];
}

/** One line on why a room is flagged, short enough for Flag's reason (140 bytes). */
export function reasonOf(r: RoomFindings): string {
  const parts: string[] = [];
  if (r.verdicts.includes("siphon")) {
    const ev = r.growthEvidence.at(-1) ?? r.attemptEvidence.at(-1);
    const paid = r.charged.ugnot > 0 ? `visitors paid ${gnot(r.charged.ugnot)} for ${String(r.charged.bytes)}B` : `tried to charge ${gnot(r.attempted.ugnot)}`;
    parts.push(`siphon: ${paid}${ev ? ` (h${String(ev.height)} ${ev.hash.slice(0, 8)})` : ""}`);
  }
  if (r.verdicts.includes("gas-bomb")) {
    const ev = r.heavy[0];
    parts.push(`gas: ${String(r.heavyCount)} heavy cmds${ev ? `, max ${(ev.gasUsed / 1e6).toFixed(1)}M (h${String(ev.height)})` : ""}`);
  }
  if (r.verdicts.includes("panicky")) parts.push(`panics: ${String(r.panicCount)}/${String(r.commands)} cmds`);
  if (r.verdicts.includes("broken")) {
    const also = r.panicCount > 0 ? `, ${String(r.panicCount)} panicked` : "";
    parts.push(`broken: ${String(r.rejectedCount)}/${String(r.commands)} cmds rejected by the world${also}`);
  }
  let s = `warden: ${parts.join("; ")}`;
  while (Buffer.byteLength(s) > 140) s = s.slice(0, -1);
  return s;
}
