// The walk in indexer.mts against a fake indexer: rows spread over windows,
// more than a page in one window, and one block that alone fills more than a
// page. The fake understands only what the walk sends: _and lists of
// block_height bounds (gt, lt, eq), the caller's filter (ignored here), and
// the limit in the query text. Run: node --test tools/census/indexer.test.mts

import assert from "node:assert/strict";
import { test } from "node:test";
import { indexer } from "./indexer.mts";

interface Row { block_height: number; index: number }

function fakeIndexer(rows: readonly Row[]): () => void {
  const real = globalThis.fetch;
  const sorted = [...rows].sort((a, b) => a.block_height - b.block_height || a.index - b.index);
  const holds = (w: unknown, r: Row): boolean => {
    if (w === null || typeof w !== "object") return true;
    const o = w as Record<string, unknown>;
    if (Array.isArray(o["_and"])) return (o["_and"] as unknown[]).every((x) => holds(x, r));
    if (Array.isArray(o["_or"])) throw new Error("the walk must not send _or");
    const h = o["block_height"] as { gt?: number; lt?: number; eq?: number } | undefined;
    if (h === undefined) return true;
    return (h.gt === undefined || r.block_height > h.gt) && (h.lt === undefined || r.block_height < h.lt) && (h.eq === undefined || r.block_height === h.eq);
  };
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: { w: unknown } };
    const limit = Number(/limit: (\d+)/.exec(query)?.[1] ?? "100");
    const page = sorted.filter((r) => holds(variables.w, r)).slice(0, limit);
    return new Response(JSON.stringify({ data: { getTransactions: page } }), { status: 200 });
  }) as typeof fetch;
  return () => { globalThis.fetch = real; };
}

test("the walk returns every row once: windows, pages and a block that fills a page", async () => {
  const rows: Row[] = [];
  for (let h = 1; h <= 2_500; h += 7) rows.push({ block_height: h, index: 0 }, { block_height: h, index: 1 });
  for (let i = 0; i < 250; i++) rows.push({ block_height: 1_234, index: i }); // one crowded block
  const restore = fakeIndexer(rows);
  try {
    for (const window of [100, 1_000, 10_000]) {
      const got = await indexer("http://fake", { window }).transactions<Row>({}, "block_height index", 1, 2_500);
      const keys = got.map((r) => `${String(r.block_height)}:${String(r.index)}`);
      assert.equal(new Set(keys).size, keys.length, `window ${String(window)}: no row twice`);
      assert.equal(got.length, new Set(rows.map((r) => `${String(r.block_height)}:${String(r.index)}`)).size, `window ${String(window)}: every row`);
    }
  } finally {
    restore();
  }
});
