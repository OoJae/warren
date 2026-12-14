// A read-only client for a tx-indexer's GraphQL endpoint: queries with
// retries, a paged walk over transactions, and block times by height.
//
// The walk goes window by window, at most `window` blocks a query (default
// 10,000), and pages inside each window until a page comes back empty. On
// 14 Dec 2026 the Onyx indexer once answered a page whose range ran from
// block 1,778,848 to the chain's head with 38 transactions spread over
// 1,784,195 to 1,852,015, where the same range holds 893, and no error; the
// same query a minute later gave a full page. Short windows keep each scan
// small. To check a run, run it again with another --window and compare.

export const INDEXERS: Record<string, string> = {
  onyx: "https://indexer.onyx.testnets.gno.land/graphql/query",
  mainnet: "https://indexer.gno.land/graphql/query",
};

export interface Indexer {
  readonly url: string;
  query<T>(q: string, variables?: Record<string, unknown>): Promise<T>;
  latestHeight(): Promise<number>;
  /** Every transaction matching `filter` up to `upTo`, oldest first. `fields` must select block_height and index. */
  transactions<T extends { block_height: number; index: number }>(
    filter: Record<string, unknown>, fields: string, from: number, upTo: number,
  ): Promise<T[]>;
  /** Block times (RFC 3339) for the given heights. */
  times(heights: Iterable<number>): Promise<Map<number, string>>;
}

export function indexer(netOrUrl: string, opts: { window?: number } = {}): Indexer {
  const url = INDEXERS[netOrUrl] ?? netOrUrl;
  if (!url.startsWith("http")) throw new Error(`unknown network ${netOrUrl}: use onyx, mainnet or an indexer URL`);
  const window = opts.window ?? 10_000;
  if (!Number.isInteger(window) || window < 1) throw new Error("window: a whole number of blocks, at least 1");

  async function query<T>(q: string, variables: Record<string, unknown> = {}): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: q, variables }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!r.ok) throw new Error(`HTTP ${String(r.status)}`);
        const j = (await r.json()) as { data?: T; errors?: unknown };
        if (j.errors !== undefined || j.data === undefined) throw new Error(JSON.stringify(j.errors).slice(0, 300));
        return j.data;
      } catch (e) {
        if (attempt >= 3) throw new Error(`indexer ${url}: ${String(e)}`);
        await new Promise((ok) => setTimeout(ok, 2000 * attempt));
      }
    }
  }

  async function transactions<T extends { block_height: number; index: number }>(
    filter: Record<string, unknown>, fields: string, from: number, upTo: number,
  ): Promise<T[]> {
    const q = `query($w: FilterTransaction!) { getTransactions(where: $w, order: {heightAndIndex: ASC}, limit: 100) { ${fields} } }`;
    const out: T[] = [];
    for (let lo = Math.max(from, 1); lo <= upTo; lo += window) {
      const hi = Math.min(lo + window - 1, upTo);
      let after: { height: number; index: number } | null = null;
      for (;;) {
        const lower: Record<string, unknown> =
          after === null
            ? { block_height: { gt: lo - 1 } }
            : { _or: [{ block_height: { gt: after.height } }, { _and: [{ block_height: { eq: after.height } }, { index: { gt: after.index } }] }] };
        const w: Record<string, unknown> = { _and: [lower, { block_height: { lt: hi + 1 } }, filter] };
        const page: T[] = (await query<{ getTransactions: T[] | null }>(q, { w })).getTransactions ?? [];
        out.push(...page);
        const last: T | undefined = page.at(-1);
        if (last === undefined) break;
        after = { height: last.block_height, index: last.index };
      }
    }
    return out;
  }

  async function times(heights: Iterable<number>): Promise<Map<number, string>> {
    // Sorted, in batches of at most 25 heights that lie within MAX_SPAN
    // blocks of each other, each bounded by its own lowest and highest
    // height. The indexer walks every block between the bounds: on Onyx, on
    // 14 Dec 2026, a batch spanning 6,000 blocks answered in 1.3 s, and one
    // spanning the 276,000 blocks between the project's first and latest
    // calls hit the 30 s query deadline.
    const MAX_SPAN = 5_000;
    const all = [...new Set(heights)].sort((a, b) => a - b);
    const batches: number[][] = [];
    for (const h of all) {
      const last = batches.at(-1);
      if (last !== undefined && last.length < 25 && h - last[0]! <= MAX_SPAN) last.push(h);
      else batches.push([h]);
    }
    const got = new Map<number, string>();
    for (const part of batches) {
      const w = {
        _and: [
          { height: { gt: part[0]! - 1 } },
          { height: { lt: part.at(-1)! + 1 } },
          { _or: part.map((h) => ({ height: { eq: h } })) },
        ],
      };
      const r = await query<{ getBlocks: { height: number; time: string }[] | null }>(
        `query($w: FilterBlock!) { getBlocks(where: $w, limit: 25) { height time } }`,
        { w },
      );
      for (const b of r.getBlocks ?? []) got.set(b.height, b.time);
    }
    return got;
  }

  return {
    url,
    query,
    latestHeight: async () => (await query<{ latestBlockHeight: number }>("{ latestBlockHeight }")).latestBlockHeight,
    transactions,
    times,
  };
}
