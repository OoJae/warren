// Decoding events: the chain's, in the two shapes the sources return them,
// and the world's own, typed.

import type { Attr, ChainEvent, Tx } from "./types.ts";
import { signer } from "./types.ts";

/** "20900ugnot", {amount, denom} or a bare number, as ugnot. Other denominations count 0. */
export function ugnotOf(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const m = /^(-?\d+)ugnot$/.exec(v.trim());
    return m?.[1] !== undefined ? Number(m[1]) : 0;
  }
  if (v !== null && typeof v === "object") {
    const o = v as { amount?: unknown; denom?: unknown };
    if (o.denom === "ugnot") return Number(o.amount ?? 0);
  }
  return 0;
}

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}

function s(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function attrsOf(v: unknown): Attr[] {
  if (!Array.isArray(v)) return [];
  return v.map((a: unknown) => {
    const o = (a ?? {}) as { key?: unknown; value?: unknown };
    return { key: s(o.key), value: s(o.value) };
  });
}

/**
 * One event as a node's JSON-RPC returns it (block_results, tx): amino JSON
 * with an "@type", numbers as strings and coins as "123ugnot".
 *
 *   {"@type":"/tm.Event","type":"Enter","attrs":[{"key":"room","value":"..."}],"pkg_path":"..."}
 *   {"@type":"/tm.StorageDepositEvent","bytes_delta":"209","fee_delta":"20900ugnot","pkg_path":"..."}
 *   {"@type":"/tm.StorageUnlockEvent","bytes_delta":"-70","fee_refund":"7000ugnot","pkg_path":"...","refund_withheld":false}
 *   {"@type":"/bank.TransferEvent","from":"g1...","to":"g1...","coins":"50000000ugnot"}
 */
export function eventFromRpc(e: unknown): ChainEvent {
  const o = (e ?? {}) as Record<string, unknown>;
  switch (o["@type"]) {
    case "/tm.Event":
      return { kind: "gno", type: s(o["type"]), pkgPath: s(o["pkg_path"]), attrs: attrsOf(o["attrs"]) };
    case "/tm.StorageDepositEvent":
      return { kind: "deposit", pkgPath: s(o["pkg_path"]), bytes: num(o["bytes_delta"]), ugnot: ugnotOf(o["fee_delta"]) };
    case "/tm.StorageUnlockEvent":
      return {
        kind: "unlock",
        pkgPath: s(o["pkg_path"]),
        bytes: num(o["bytes_delta"]),
        ugnot: ugnotOf(o["fee_refund"]),
        withheld: o["refund_withheld"] === true,
      };
    case "/bank.TransferEvent":
      return { kind: "transfer", from: s(o["from"]), to: s(o["to"]), coins: s(o["coins"]) };
    default:
      return { kind: "unknown", raw: JSON.stringify(e) };
  }
}

/**
 * One event as the tx-indexer's GraphQL returns it (the Event union, with
 * __typename asked for): numbers as numbers and coins as {amount, denom}.
 */
export function eventFromIndexer(e: unknown): ChainEvent {
  const o = (e ?? {}) as Record<string, unknown>;
  switch (o["__typename"]) {
    case "GnoEvent":
      return { kind: "gno", type: s(o["type"]), pkgPath: s(o["pkg_path"]), attrs: attrsOf(o["attrs"]) };
    case "StorageDepositEvent":
      return { kind: "deposit", pkgPath: s(o["pkg_path"]), bytes: num(o["bytes_delta"]), ugnot: ugnotOf(o["fee_delta"]) };
    case "StorageUnlockEvent":
      return {
        kind: "unlock",
        pkgPath: s(o["pkg_path"]),
        bytes: num(o["bytes_delta"]),
        ugnot: ugnotOf(o["fee_refund"]),
        withheld: o["refund_withheld"] === true,
      };
    case "TransferEvent":
      return { kind: "transfer", from: s(o["from"]), to: s(o["to"]), coins: s(o["coins"]) };
    default:
      return { kind: "unknown", raw: s(o["value"]) || JSON.stringify(e) };
  }
}

/**
 * The world's events and their attributes, as world/v1 emits them through
 * its one `event` function (world.gno and build.gno, wd.event(...)).
 */
export const WORLD_EVENTS = {
  Register: ["room", "slug", "owner", "listed"],
  Update: ["room"],
  Dig: ["from", "dir", "to"],
  Undig: ["from", "dir", "to"],
  Open: ["room", "open"],
  Offer: ["room", "from", "to"],
  Transfer: ["room", "from", "to"],
  Tip: ["room", "amount"],
  Claim: ["room", "to", "amount"],
  Listed: ["room", "listed"],
  PolicyOffer: ["policy"],
  Policy: ["policy"],
  Spawn: ["room"],
  SuccessorOffer: ["successor"],
  Successor: ["successor"],
  Flag: ["room", "name"],
  Resident: ["name", "kind"],
  Leave: ["name"],
  Join: ["name"],
  Say: ["room", "name", "text"],
  Emote: ["room", "name", "text"],
  Enter: ["room", "name", "from"],
  Grant: ["room", "name", "serial", "kind", "item"],
  Solved: ["room", "name"],
} as const satisfies Record<string, readonly string[]>;

export type WorldEventType = keyof typeof WORLD_EVENTS;

export const WORLD_EVENT_TYPES = Object.keys(WORLD_EVENTS) as WorldEventType[];

export function isWorldEventType(t: string): t is WorldEventType {
  return Object.hasOwn(WORLD_EVENTS, t);
}

interface WorldEventOf<T extends WorldEventType> {
  /** unique and stable across sources: the tx hash and the event's position in the tx */
  readonly id: string;
  readonly type: T;
  readonly attrs: { readonly [K in (typeof WORLD_EVENTS)[T][number]]: string };
  readonly height: number;
  readonly txHash: string;
  readonly txIndex: number;
  readonly eventIndex: number;
  /** who signed the transaction that emitted it ("" if unknown) */
  readonly caller: string;
}

export type WorldEvent = { [T in WorldEventType]: WorldEventOf<T> }[WorldEventType];

/**
 * The world's events in a transaction, in order. Only events whose pkg_path
 * is the world count: any realm can emit an event named "Solved", and a
 * room's handler runs inside the world's transactions, so an event from
 * anywhere else is the room speaking, not the world.
 */
export function worldEvents(tx: Tx, world: string): WorldEvent[] {
  const out: WorldEvent[] = [];
  const caller = signer(tx);
  tx.events.forEach((e, i) => {
    if (e.kind !== "gno" || e.pkgPath !== world || !isWorldEventType(e.type)) return;
    const keys: readonly string[] = WORLD_EVENTS[e.type];
    const attrs: Record<string, string> = {};
    for (const k of keys) {
      const a = e.attrs.find((x) => x.key === k);
      if (a === undefined) return; // not the shape this world emits: skip it
      attrs[k] = a.value;
    }
    out.push({
      id: `${tx.hash}#${String(i)}`,
      type: e.type,
      attrs,
      height: tx.height,
      txHash: tx.hash,
      txIndex: tx.index,
      eventIndex: i,
      caller,
    } as WorldEvent);
  });
  return out;
}

/** "1000000ugnot" as "1 GNOT", "1500ugnot" as "0.0015 GNOT". */
export function gnot(ugnot: number): string {
  const sign = ugnot < 0 ? "-" : "";
  const u = Math.abs(Math.trunc(ugnot));
  const whole = Math.floor(u / 1_000_000);
  const frac = String(u % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return `${sign}${String(whole)}${frac ? `.${frac}` : ""} GNOT`;
}
