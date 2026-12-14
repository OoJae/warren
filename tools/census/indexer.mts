// A read-only client for a tx-indexer's GraphQL endpoint: queries with
// retries, a paged walk over transactions, and block times by height.
//
// The walk goes window by window, at most `window` blocks a query (default
// 10,000), and pages inside each window by block height alone. A cursor of
// the usual shape, `_or: [{height > H}, {height = H, index > I}]`, is
// answered with nothing at all on the Onyx indexer when the filter also
// names a message. On 14 Dec 2026, in window 1,710,001 to 1,720,000, the
// page after the first 100 enables (the last at height 1,717,344) came back
// empty with that cursor and held 9 with `height > 1,717,344`; one query
// with limit 1,000 gave all 109. So the walk used to stop at the first 100
// matches of every window. Now each page starts again at the
// last height it saw, rows are kept once by height and index, and a window
// ends when a page brings nothing new. A block whose matches fill a whole
// page is read on its own. To check a run, run it again with another
// --window and compare: the two must agree.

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
    const LIMIT = 100;
    const page = async (w: Record<string, unknown>, limit: number): Promise<T[]> =>
      (await query<{ getTransactions: T[] | null }>(
        `query($w: FilterTransaction!) { getTransactions(where: $w, order: {heightAndIndex: ASC}, limit: ${String(limit)}) { ${fields} } }`,
        { w },
      )).getTransactions ?? [];
    const out: T[] = [];
    const seen = new Set<string>();
    // take keeps the rows not seen before and says how many there were.
    const take = (rows: readonly T[]): number => {
      let fresh = 0;
      for (const t of rows) {
        const k = `${String(t.block_height)}:${String(t.index)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(t);
        fresh++;
      }
      return fresh;
    };
    for (let lo = Math.max(from, 1); lo <= upTo; lo += window) {
      const hi = Math.min(lo + window - 1, upTo);
      let cursor = lo; // the lowest height the next page may hold
      for (;;) {
        const rows = await page({ _and: [{ block_height: { gt: cursor - 1 } }, { block_height: { lt: hi + 1 } }, filter] }, LIMIT);
        const fresh = take(rows);
        const last = rows.at(-1);
        if (last === undefined) break;
        if (rows.length >= LIMIT && rows[0]!.block_height === last.block_height) {
          // One block fills the page: read it whole, then go past it.
          take(await page({ _and: [{ block_height: { eq: last.block_height } }, filter] }, 10_000));
          cursor = last.block_height + 1;
          continue;
        }
        if (fresh === 0) break;
        cursor = last.block_height;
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
