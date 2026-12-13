// A gnolang tx-indexer's GraphQL API, read-only. Onyx's is at
// https://indexer.onyx.testnets.gno.land/graphql/query and mainnet's at
// https://indexer.gno.land/graphql/query (both checked, same schema):
//
//   getTransactions(where: FilterTransaction!, order: {heightAndIndex: ASC|DESC}, limit: Int): [Transaction!]
//   latestBlockHeight: Int!
//
// A filter on messages.value.MsgCall matches any message that is not a
// MsgCall (an auth session message, say) as well, so it is always paired
// with messages.typeUrl "exec". Every filter here is checked again on this
// side, so a looser server never lets the wrong transaction through.

import { eventFromIndexer } from "./events.ts";
import type { FetchOpts } from "./rpc.ts";
import type { Msg, Tx } from "./types.ts";

const TX_FIELDS = `
  hash index success block_height gas_wanted gas_used
  messages { typeUrl value { __typename
    ... on MsgCall { caller send pkg_path func args max_deposit }
    ... on MsgAddPackage { creator package { path } max_deposit }
    ... on MsgRun { caller }
    ... on BankMsgSend { from_address to_address amount } } }
  response { log error events { __typename
    ... on GnoEvent { type pkg_path attrs { key value } }
    ... on StorageDepositEvent { bytes_delta fee_delta { amount denom } pkg_path }
    ... on StorageUnlockEvent { bytes_delta fee_refund { amount denom } pkg_path refund_withheld }
    ... on TransferEvent { from to coins }
    ... on UnknownEvent { value } } }`;

const TXS_QUERY = `query Txs($where: FilterTransaction!, $limit: Int) {
  getTransactions(where: $where, order: {heightAndIndex: ASC}, limit: $limit) {${TX_FIELDS} }
}`;

/** A Transaction as the query above returns it. */
export interface IndexerTx {
  readonly hash: string;
  readonly index: number;
  readonly success: boolean;
  readonly block_height: number;
  readonly gas_wanted: number;
  readonly gas_used: number;
  readonly messages: readonly { readonly typeUrl: string; readonly value: Record<string, unknown> | null }[];
  readonly response: { readonly log: string; readonly error: string; readonly events: readonly unknown[] | null };
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function msgFromIndexer(m: IndexerTx["messages"][number]): Msg {
  const v = m.value ?? {};
  switch (v["__typename"]) {
    case "MsgCall":
      return {
        kind: "call",
        caller: str(v["caller"]),
        pkgPath: str(v["pkg_path"]),
        func: str(v["func"]),
        args: Array.isArray(v["args"]) ? (v["args"] as unknown[]).map(str) : [],
        send: str(v["send"]),
        maxDeposit: str(v["max_deposit"]),
      };
    case "MsgAddPackage": {
      const pkg = (v["package"] ?? {}) as { path?: unknown };
      return { kind: "addpkg", creator: str(v["creator"]), pkgPath: str(pkg.path), maxDeposit: str(v["max_deposit"]) };
    }
    case "MsgRun":
      return { kind: "run", caller: str(v["caller"]) };
    case "BankMsgSend":
      return { kind: "send", from: str(v["from_address"]), to: str(v["to_address"]), amount: str(v["amount"]) };
    default:
      return { kind: "other", type: m.typeUrl };
  }
}

export function txFromIndexer(t: IndexerTx): Tx {
  return {
    hash: t.hash,
    height: t.block_height,
    index: t.index,
    success: t.success,
    gasWanted: t.gas_wanted,
    gasUsed: t.gas_used,
    msgs: t.messages.map(msgFromIndexer),
    events: (t.response.events ?? []).map(eventFromIndexer),
    error: t.success ? "" : t.response.error || t.response.log,
    log: t.response.log,
  };
}

/** What a watcher follows: the world, and realms whose freed storage it wants to see refunded. */
export interface Scope {
  readonly world: string;
  /** realms (rooms) whose storage events count even in transactions that never touch the world */
  readonly realms?: readonly string[];
}

/** True when a transaction belongs to the scope: a call to the world, a world event, or storage events of a realm in scope. */
export function inScope(tx: Tx, scope: Scope): boolean {
  if (tx.msgs.some((m) => m.kind === "call" && m.pkgPath === scope.world)) return true;
  const realms = new Set(scope.realms ?? []);
  return tx.events.some(
    (e) => (e.kind === "gno" && e.pkgPath === scope.world) || ((e.kind === "deposit" || e.kind === "unlock") && realms.has(e.pkgPath)),
  );
}

/** The indexer filter for a scope. */
export function scopeFilter(scope: Scope): Record<string, unknown> {
  return {
    _or: [
      { messages: { typeUrl: { eq: "exec" }, value: { MsgCall: { pkg_path: { eq: scope.world } } } } },
      { response: { events: { GnoEvent: { pkg_path: { eq: scope.world } } } } },
      ...(scope.realms ?? []).map((r) => ({ response: { events: { StorageUnlockEvent: { pkg_path: { eq: r } } } } })),
    ],
  };
}

export class Indexer {
  readonly url: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  /** transactions a page asks for */
  readonly pageSize: number;

  constructor(url: string, o: FetchOpts & { pageSize?: number } = {}) {
    this.url = url;
    this.timeoutMs = o.timeoutMs ?? 30_000;
    this.fetchFn = o.fetch ?? fetch;
    this.pageSize = o.pageSize ?? 100;
  }

  async query<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const r = await this.fetchFn(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!r.ok) throw new Error(`indexer: HTTP ${String(r.status)}`);
    const j = (await r.json()) as { data?: T; errors?: unknown };
    if (j.errors !== undefined || j.data === undefined) throw new Error(`indexer: ${JSON.stringify(j.errors).slice(0, 300)}`);
    return j.data;
  }

  async latestHeight(): Promise<number> {
    return (await this.query<{ latestBlockHeight: number }>("{ latestBlockHeight }")).latestBlockHeight;
  }

  /** One page of raw transactions matching `where`, oldest first. */
  async page(where: Record<string, unknown>, limit = this.pageSize): Promise<IndexerTx[]> {
    return (await this.query<{ getTransactions: IndexerTx[] | null }>(TXS_QUERY, { where, limit })).getTransactions ?? [];
  }

  /** Every transaction in scope in [from, to], oldest first, a page at a time. */
  async *txs(from: number, to: number, scope: Scope): AsyncGenerator<Tx> {
    let after: { height: number; index: number } | null = null;
    for (;;) {
      const lower: Record<string, unknown> =
        after === null
          ? { block_height: { gt: from - 1 } }
          : { _or: [{ block_height: { gt: after.height } }, { _and: [{ block_height: { eq: after.height } }, { index: { gt: after.index } }] }] };
      const where = { _and: [lower, { block_height: { lt: to + 1 } }, scopeFilter(scope)] };
      const page = await this.page(where);
      for (const t of page) {
        const tx = txFromIndexer(t);
        if (inScope(tx, scope)) yield tx;
      }
      // An empty page ends it, not a short one: a server may cap the limit.
      const last = page.at(-1);
      if (last === undefined) return;
      after = { height: last.block_height, index: last.index };
    }
  }
}
