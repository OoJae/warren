// The clients against recorded responses served by a fake fetch: the RPC
// block scan, the indexer's paging, and follow().

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Indexer, Rpc, WORLD_PATH, follow, indexerSource, rpcSource, scopeFilter, type IndexerTx } from "../src/index.ts";

const fx = (f: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", f), "utf8"));
const rpcFx = fx("gnodev-rpc.json") as { blocks: Record<string, { block: unknown; block_results: unknown }>; blockchain_180_192: unknown };
const onyx = fx("onyx-indexer.json") as { spikeTxs: IndexerTx[]; gameTxs: IndexerTx[] };

const bodyOf = (init?: RequestInit): string => (typeof init?.body === "string" ? init.body : "");

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

/** A node that knows the recorded blocks; every other height is empty. */
function fakeNode(latest: number): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const answer = (init?: RequestInit): Response => {
    const req = JSON.parse(bodyOf(init)) as { method: string; params: Record<string, string> };
    calls.push(req.method);
    const h = req.params["height"] ?? "";
    switch (req.method) {
      case "status":
        return json({ result: { node_info: { network: "dev" }, sync_info: { latest_block_height: String(latest) } } });
      case "blockchain": {
        const lo = Number(req.params["minHeight"]);
        const hi = Number(req.params["maxHeight"]);
        const metas = [];
        for (let i = hi; i >= lo; i--) metas.push({ header: { height: String(i), num_txs: rpcFx.blocks[String(i)] ? "1" : "0" } });
        return json({ result: { last_height: String(latest), block_metas: metas } });
      }
      case "block":
        return json({ result: rpcFx.blocks[h]?.block ?? { block: { data: { txs: null } } } });
      case "block_results":
        return json({ result: rpcFx.blocks[h]?.block_results });
      default:
        return json({ error: { message: "no such method" } });
    }
  };
  const f = ((_url: unknown, init?: RequestInit) => Promise.resolve(answer(init))) as typeof fetch;
  return { fetch: f, calls };
}

describe("Rpc", () => {
  it("finds the busy blocks and joins each tx with its result", async () => {
    const node = fakeNode(192);
    const rpc = new Rpc("http://node", { fetch: node.fetch });
    expect(await rpc.latestHeight()).toBe(192);
    const txs = [];
    for await (const t of rpc.txs(180, 192)) txs.push(t);
    expect(txs.map((t) => [t.height, t.success])).toEqual([
      [183, true],
      [185, false],
      [191, false],
    ]);
    // one page of block metas, then block and block_results per busy block
    expect(node.calls.filter((c) => c === "blockchain")).toHaveLength(1);
    expect(node.calls.filter((c) => c === "block_results")).toHaveLength(3);
  });

  it("is a Source that keeps only the world's traffic", async () => {
    const src = rpcSource(new Rpc("http://node", { fetch: fakeNode(130).fetch }));
    const got = [];
    for await (const t of src.txs(60, 130, { world: WORLD_PATH })) got.push(t.height);
    // 63: a room's deploy (its Register), 89: a Join, 116 and 118: commands; 87, a bank send, is not the world's
    expect(got).toEqual([63, 89, 116, 118]);
  });
});

describe("Indexer", () => {
  it("pages through results after the last height and index, and stops on an empty page", async () => {
    const all = [...onyx.spikeTxs];
    const wheres: unknown[] = [];
    const answer = (init?: RequestInit): Response => {
      const body = JSON.parse(bodyOf(init)) as { query: string; variables: { where: unknown; limit: number } };
      if (body.query.includes("latestBlockHeight")) return json({ data: { latestBlockHeight: 1578800 } });
      wheres.push(body.variables.where);
      // serve two per page, honouring the cursor the client sends
      const w = JSON.stringify(body.variables.where);
      const after = /"block_height":\{"eq":(\d+)\}\},\{"index":\{"gt":(\d+)\}/.exec(w);
      const rest = after ? all.filter((t) => t.block_height > Number(after[1]) || (t.block_height === Number(after[1]) && t.index > Number(after[2]))) : all;
      return json({ data: { getTransactions: rest.slice(0, 2) } });
    };
    const f = ((_url: unknown, init?: RequestInit) => Promise.resolve(answer(init))) as typeof fetch;
    const ix = new Indexer("http://indexer", { fetch: f, pageSize: 2 });
    const scope = { world: "gno.land/r/nym-warren001/spike/world/v1" };
    const got = [];
    for await (const t of ix.txs(1578600, 1578800, scope)) got.push(t.hash);
    expect(got).toEqual(onyx.spikeTxs.map((t) => t.hash));
    expect(wheres).toHaveLength(3);
    // the server-side filter: calls to the world (typeUrl pinned to exec), or world events
    expect(JSON.stringify(wheres[0])).toContain(JSON.stringify(scopeFilter(scope)));
    expect(await indexerSource(ix).latestHeight()).toBe(1578800);
  });

  it("refuses a GraphQL error", async () => {
    const f = (() => Promise.resolve(json({ errors: [{ message: "bad filter" }] }))) as typeof fetch;
    await expect(new Indexer("http://indexer", { fetch: f }).latestHeight()).rejects.toThrow(/bad filter/);
  });
});

describe("follow", () => {
  it("reads in spans, retries a failed read, and ends at `to`", async () => {
    const node = fakeNode(200);
    let fail = 1;
    const base = rpcSource(new Rpc("http://node", { fetch: node.fetch }));
    const src = {
      ...base,
      span: 50,
      latestHeight: () => {
        if (fail-- > 0) return Promise.reject(new Error("node down"));
        return base.latestHeight();
      },
    };
    const errors: unknown[] = [];
    const batches = [];
    for await (const b of follow(src, { from: 80, to: 190, scope: () => ({ world: WORLD_PATH }), intervalMs: 1, onError: (e) => errors.push(e) })) {
      batches.push([b.from, b.to, b.txs.map((t) => t.height)]);
    }
    expect(errors).toHaveLength(1);
    expect(batches).toEqual([
      [80, 129, [89, 116, 118]],
      [130, 179, []],
      [180, 190, [183, 185]],
    ]);
  });
});
