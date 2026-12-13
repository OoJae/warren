// A node's JSON-RPC, read-only: what a watcher needs when there is no
// indexer (a local gnodev has none). Blocks are scanned for transactions and
// each transaction is joined with its result.

import { eventFromRpc } from "./events.ts";
import { decodeTx, txHash } from "./proto.ts";
import type { Tx } from "./types.ts";

export interface FetchOpts {
  readonly timeoutMs?: number;
  /** for tests */
  readonly fetch?: typeof fetch;
}

/** A deliver_tx result as block_results returns it. */
export interface RpcTxResult {
  readonly ResponseBase: {
    readonly Error: unknown;
    readonly Data: string | null;
    readonly Events: readonly unknown[] | null;
    readonly Log: string;
    readonly Info: string;
  };
  readonly GasWanted: string;
  readonly GasUsed: string;
}

/** The text of a result's error: an abci.StringError's value, or whatever else is there. */
function errorText(err: unknown, log: string): string {
  if (err === null || err === undefined) return "";
  const o = err as { value?: unknown };
  if (typeof o.value === "string" && o.value !== "") return o.value;
  return log || JSON.stringify(err);
}

/** Join a transaction's bytes (base64, from block) with its result (from block_results). */
export function txFromRpc(height: number, index: number, txB64: string, r: RpcTxResult): Tx {
  const bytes = Buffer.from(txB64, "base64");
  const msgs = ((): Tx["msgs"] => {
    try {
      return decodeTx(bytes).msgs;
    } catch {
      return [{ kind: "other", type: "undecodable" }];
    }
  })();
  const rb = r.ResponseBase;
  const error = errorText(rb.Error, rb.Log);
  return {
    hash: txHash(bytes),
    height,
    index,
    success: error === "",
    gasWanted: Number(r.GasWanted),
    gasUsed: Number(r.GasUsed),
    msgs,
    events: (rb.Events ?? []).map(eventFromRpc),
    error,
    log: rb.Log,
  };
}

export class Rpc {
  readonly url: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private id = 0;

  constructor(url: string, o: FetchOpts = {}) {
    this.url = url.replace(/\/+$/, "");
    this.timeoutMs = o.timeoutMs ?? 30_000;
    this.fetchFn = o.fetch ?? fetch;
  }

  async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const r = await this.fetchFn(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!r.ok) throw new Error(`rpc ${method}: HTTP ${String(r.status)}`);
    const j = (await r.json()) as { result?: T; error?: unknown };
    if (j.error !== undefined || j.result === undefined) throw new Error(`rpc ${method}: ${JSON.stringify(j.error).slice(0, 300)}`);
    return j.result;
  }

  async status(): Promise<{ network: string; height: number }> {
    const r = await this.call<{ node_info: { network: string }; sync_info: { latest_block_height: string } }>("status", {});
    return { network: r.node_info.network, height: Number(r.sync_info.latest_block_height) };
  }

  async latestHeight(): Promise<number> {
    return (await this.status()).height;
  }

  /** Heights in [min, max] (at most 20 a call, the node's page) with at least one transaction. */
  async busyHeights(min: number, max: number): Promise<number[]> {
    const out: number[] = [];
    for (let lo = min; lo <= max; lo += 20) {
      const hi = Math.min(max, lo + 19);
      const r = await this.call<{ block_metas: { header: { height: string; num_txs: string } }[] }>("blockchain", {
        minHeight: String(lo),
        maxHeight: String(hi),
      });
      for (const m of r.block_metas) if (Number(m.header.num_txs) > 0) out.push(Number(m.header.height));
    }
    return out.sort((a, b) => a - b);
  }

  /** The transactions of one block, joined with their results. */
  async blockTxs(height: number): Promise<Tx[]> {
    const b = await this.call<{ block: { data: { txs: string[] | null } } }>("block", { height: String(height) });
    const txs = b.block.data.txs ?? [];
    if (txs.length === 0) return [];
    const r = await this.call<{ results: { deliver_tx: RpcTxResult[] | null } }>("block_results", { height: String(height) });
    const res = r.results.deliver_tx ?? [];
    return txs.map((t, i) => {
      const result = res[i];
      if (result === undefined) throw new Error(`rpc: block ${String(height)} has no result for tx ${String(i)}`);
      return txFromRpc(height, i, t, result);
    });
  }

  /** Every transaction in [from, to], in order. */
  async *txs(from: number, to: number): AsyncGenerator<Tx> {
    for (const h of await this.busyHeights(Math.max(1, from), to)) yield* await this.blockTxs(h);
  }

  /**
   * A package's metadata (vm/qpkgmeta_json): its status ("inert" until an
   * approver enables it, on chains that gate deploys), creator and height.
   * null when the node has no such package.
   */
  async pkgMeta(pkgPath: string): Promise<Record<string, unknown> | null> {
    const r = await this.call<{ response: { ResponseBase: { Error: unknown; Data: string | null } } }>("abci_query", {
      path: "vm/qpkgmeta_json",
      data: Buffer.from(pkgPath).toString("base64"),
    });
    const rb = r.response.ResponseBase;
    if ((rb.Error !== null && rb.Error !== undefined) || !rb.Data) return null;
    return JSON.parse(Buffer.from(rb.Data, "base64").toString()) as Record<string, unknown>;
  }

  /**
   * Evaluate a read-only expression in a realm (vm/qeval_json) and return
   * its first result's string value: the world's JSON reads.
   */
  async qeval(pkgPath: string, expr: string): Promise<string> {
    const data = Buffer.from(`${pkgPath}.${expr}`).toString("base64");
    const r = await this.call<{ response: { ResponseBase: { Error: unknown; Data: string | null; Log: string } } }>("abci_query", {
      path: "vm/qeval_json",
      data,
    });
    const rb = r.response.ResponseBase;
    if (rb.Error !== null && rb.Error !== undefined) throw new Error(`qeval ${expr}: ${(rb.Log || JSON.stringify(rb.Error)).slice(0, 300)}`);
    const j = JSON.parse(Buffer.from(rb.Data ?? "", "base64").toString()) as { results?: { V?: { value?: unknown } }[] };
    const v = j.results?.[0]?.V?.value;
    return typeof v === "string" ? v : "";
  }
}
