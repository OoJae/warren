// Watches what pool accounts do on chain, through @warren/feed (the
// tx-indexer on Onyx and mainnet, block scanning on a local gnodev), and
// ends a pass the moment its holder does one of two things a guest pass
// does not allow:
//
//   - Flag a room. The world lets a session key flag (build.gno Flag), and
//     keeps one flag per account for good, so a pool account's flag cannot
//     be taken back. The pass ends and its client gets no pass for a week.
//   - Pay for storage in a realm other than the world. A hand-signed command
//     can set any max_deposit, so a room that stores data at its visitors'
//     cost can take up to a pass's whole cap in one command; that deposit
//     stays with the room. The pass ends and its client is banned.
//
// Both act after the transaction landed. Before the watcher's next read a
// guest can land more: one transaction can hold several messages (a flag on
// every listed room, several commands), and more transactions can follow it.
// The session cap is the bound on money; a flag is permanent either way.
//
// The watcher acts on the pass that held the account at the transaction's
// height (pool.ts endForAbuse), so a flag read late still reaches the guest
// who sent it, not the next guest on the same account.

import { Indexer, Rpc as FeedRpc, follow, indexerSource, rpcSource, signer, type Source, type Tx } from "@warren/feed";
import type { Log, Pool } from "./pool.ts";

export interface Verdict {
  readonly address: string;
  readonly reason: string;
  /** the transaction's height: which pass held the account then */
  readonly height: number;
}

/** What, if anything, a pool account's transaction did that ends its pass. */
export function assess(tx: Tx, pool: { isPoolAddress(a: string): boolean; readonly treasury: string }, world: string, foreignDepositUgnot: bigint): Verdict | null {
  if (!tx.success) return null;
  const who = signer(tx);
  if (who === "" || who === pool.treasury || !pool.isPoolAddress(who)) return null;
  const flag = tx.msgs.find((m) => m.kind === "call" && m.pkgPath === world && m.func === "Flag");
  if (flag?.kind === "call") return { address: who, reason: `flagged ${flag.args[0] ?? "a room"} (tx ${tx.hash})`, height: tx.height };
  let foreign = 0n;
  const where = new Set<string>();
  for (const e of tx.events) {
    if (e.kind === "deposit" && e.pkgPath !== world) {
      foreign += BigInt(e.ugnot);
      where.add(e.pkgPath);
    }
  }
  if (foreign > foreignDepositUgnot) return { address: who, reason: `paid ${foreign.toString()} ugnot of storage to ${[...where].join(", ")} (tx ${tx.hash})`, height: tx.height };
  return null;
}

export interface WatchOptions {
  readonly rpc: string;
  /** a tx-indexer's GraphQL URL; "" scans blocks over RPC */
  readonly indexer: string;
  readonly intervalMs?: number;
  readonly signal?: AbortSignal;
}

export function sourceOf(o: WatchOptions): Source {
  return o.indexer === "" ? rpcSource(new FeedRpc(o.rpc)) : indexerSource(new Indexer(o.indexer));
}

/** Follows the chain from the pool's saved height until the signal aborts. */
export async function watch(pool: Pool, o: WatchOptions, log: Log): Promise<void> {
  const source = sourceOf(o);
  const world = pool.snapshot().world;
  const batches = follow(source, {
    from: pool.watchFrom,
    scope: () => ({ world }),
    intervalMs: o.intervalMs ?? 3000,
    ...(o.signal ? { signal: o.signal } : {}),
    onError: (e) => { log(`watch: ${e instanceof Error ? e.message : String(e)}`); },
  });
  for await (const b of batches) {
    for (const tx of b.txs) {
      const v = assess(tx, pool, world, pool.cfg.foreignDepositUgnot);
      if (v) {
        log(`watch: ${v.address} ${v.reason}`);
        await pool.endForAbuse(v.address, v.reason, v.height).catch((e: unknown) => { log(`watch: could not end the pass: ${e instanceof Error ? e.message : String(e)}`); });
      }
    }
    await pool.setWatchFrom(b.to + 1);
  }
}
