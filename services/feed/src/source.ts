// Where transactions come from, whichever backend serves them, and a loop
// that follows the chain from a height on.

import { Indexer, inScope, type Scope } from "./indexer.ts";
import type { Network } from "./networks.ts";
import { Rpc } from "./rpc.ts";
import type { Tx } from "./types.ts";

export interface Source {
  /** "indexer <url>" or "rpc <url>", for reports */
  readonly label: string;
  /** the highest height the source has */
  latestHeight(): Promise<number>;
  /** every transaction in scope in [from, to], oldest first */
  txs(from: number, to: number, scope: Scope): AsyncIterable<Tx>;
  /** the most heights one batch of follow() covers */
  readonly span: number;
}

export function indexerSource(ix: Indexer): Source {
  return {
    label: `indexer ${ix.url}`,
    latestHeight: () => ix.latestHeight(),
    txs: (from, to, scope) => ix.txs(from, to, scope),
    span: 1_000_000,
  };
}

/** Scans every block over RPC: right for a local gnodev, slow for a long public chain. */
export function rpcSource(rpc: Rpc): Source {
  return {
    label: `rpc ${rpc.url}`,
    latestHeight: () => rpc.latestHeight(),
    async *txs(from, to, scope) {
      for await (const tx of rpc.txs(from, to)) if (inScope(tx, scope)) yield tx;
    },
    span: 2_000,
  };
}

/** The network's indexer if it has one, its RPC otherwise. */
export function sourceFor(net: Network): Source {
  return net.indexer !== null ? indexerSource(new Indexer(net.indexer)) : rpcSource(new Rpc(net.rpc));
}

export interface Batch {
  /** the heights this batch covers, both included */
  readonly from: number;
  readonly to: number;
  readonly txs: readonly Tx[];
  /** true once the batch reached the source's latest height */
  readonly caughtUp: boolean;
}

export interface FollowOpts {
  /** first height to read */
  readonly from: number;
  /** stop after this height (a one-shot run); undefined follows the chain */
  readonly to?: number;
  readonly intervalMs?: number;
  readonly signal?: AbortSignal;
  /** called when a read fails; follow() waits and tries the same heights again */
  readonly onError?: (e: unknown) => void;
  /** the scope may grow as rooms appear: it is asked again for every batch */
  readonly scope: () => Scope;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((ok) => {
    if (signal?.aborted === true) {
      ok();
      return;
    }
    const t = setTimeout(ok, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        ok();
      },
      { once: true },
    );
  });
}

/**
 * Batches of transactions from `from` on, in order, each covering at most
 * the source's span. The caller persists `to` after handling a batch and
 * resumes at to + 1. With `to` set it ends there; otherwise it polls for new
 * blocks until the signal aborts.
 */
export async function* follow(source: Source, o: FollowOpts): AsyncGenerator<Batch> {
  let next = Math.max(1, o.from);
  const interval = o.intervalMs ?? 5_000;
  while (o.signal?.aborted !== true) {
    let latest: number;
    try {
      latest = await source.latestHeight();
    } catch (e) {
      o.onError?.(e);
      await sleep(interval, o.signal);
      continue;
    }
    const end = o.to !== undefined ? Math.min(o.to, latest) : latest;
    if (next > end) {
      if (o.to !== undefined && next > o.to) return;
      await sleep(interval, o.signal);
      continue;
    }
    const to = Math.min(end, next + source.span - 1);
    const txs: Tx[] = [];
    try {
      for await (const tx of source.txs(next, to, o.scope())) txs.push(tx);
    } catch (e) {
      o.onError?.(e);
      await sleep(interval, o.signal);
      continue;
    }
    yield { from: next, to, txs, caughtUp: to >= latest };
    next = to + 1;
    if (o.to !== undefined && next > o.to) return;
  }
}
