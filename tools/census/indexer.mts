// A read-only client for a tx-indexer's GraphQL endpoint: queries with
// retries, a paged walk over transactions, and block times by height.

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

export function indexer(netOrUrl: string): Indexer {
  const url = INDEXERS[netOrUrl] ?? netOrUrl;
  if (!url.startsWith("http")) throw new Error(`unknown network ${netOrUrl}: use onyx, mainnet or an indexer URL`);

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
    let after: { height: number; index: number } | null = null;
    for (;;) {
      const lower: Record<string, unknown> =
        after === null
          ? { block_height: { gt: from - 1 } }
          : { _or: [{ block_height: { gt: after.height } }, { _and: [{ block_height: { eq: after.height } }, { index: { gt: after.index } }] }] };
      const w: Record<string, unknown> = { _and: [lower, { block_height: { lt: upTo + 1 } }, filter] };
      const page: T[] = (await query<{ getTransactions: T[] | null }>(q, { w })).getTransactions ?? [];
      out.push(...page);
      const last: T | undefined = page.at(-1);
      if (last === undefined) return out;
      after = { height: last.block_height, index: last.index };
    }
  }

  async function times(heights: Iterable<number>): Promise<Map<number, string>> {
    // Sorted, in batches of 25, each bounded by its own lowest and highest
    // height: an unbounded _or over heights far apart hits the indexer's
    // 30 s query deadline.
    const all = [...new Set(heights)].sort((a, b) => a - b);
    const got = new Map<number, string>();
    for (let i = 0; i < all.length; i += 25) {
      const part = all.slice(i, i + 25);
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
