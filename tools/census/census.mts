// The census: unique addresses, transactions that call the project's realms
// directly, and monthly active addresses, read from a tx-indexer, with the
// team's own addresses and declared AI left out. Read-only: it sends nothing
// but GraphQL queries.
//
//   node tools/census/census.mts [onyx|mainnet|<indexer url>] [--prefix <path prefix>] [--from <height>]
//
// It prints one JSON object. The rules are in count.mts and README.md.

import { readFile } from "node:fs/promises";
import { checkTeamFile, count, exclusions, type CallTx } from "./count.mts";

const INDEXERS: Record<string, string> = {
  onyx: "https://indexer.onyx.testnets.gno.land/graphql/query",
  mainnet: "https://indexer.gno.land/graphql/query",
};

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : fallback;
}

const net = process.argv[2] !== undefined && !process.argv[2].startsWith("--") ? process.argv[2] : "onyx";
const url = INDEXERS[net] ?? net;
const prefix = arg("--prefix", "gno.land/r/nym-warren001/");
const from = Number(arg("--from", "1"));
if (!url.startsWith("http")) throw new Error(`unknown network ${net}: use onyx, mainnet or an indexer URL`);
if (!/^gno\.land\/r\/[a-z0-9_./-]+$/.test(prefix)) throw new Error(`--prefix must be a realm path prefix such as gno.land/r/nym-warren001/`);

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

// A filter on messages.value.MsgCall also matches messages that are not
// MsgCalls, so it is paired with typeUrl "exec", and every result is
// checked again below. like is a regular expression on this indexer.
const escaped = "^" + prefix.replace(/[.]/g, "\\.");
const inScope = (path: string): boolean => path.startsWith(prefix);

interface RawTx {
  hash: string;
  index: number;
  success: boolean;
  block_height: number;
  messages: { typeUrl: string; value: { __typename?: string; caller?: string; pkg_path?: string; func?: string } | null }[];
}

const TXS = `query($w: FilterTransaction!) { getTransactions(where: $w, order: {heightAndIndex: ASC}, limit: 100) {
  hash index success block_height messages { typeUrl value { __typename ... on MsgCall { caller pkg_path func } } } } }`;

const latest = (await query<{ latestBlockHeight: number }>("{ latestBlockHeight }")).latestBlockHeight;
const txs: CallTx[] = [];
let after: { height: number; index: number } | null = null;
for (;;) {
  const lower: Record<string, unknown> =
    after === null
      ? { block_height: { gt: from - 1 } }
      : { _or: [{ block_height: { gt: after.height } }, { _and: [{ block_height: { eq: after.height } }, { index: { gt: after.index } }] }] };
  const w: Record<string, unknown> = { _and: [lower, { block_height: { lt: latest + 1 } }, { messages: { typeUrl: { eq: "exec" }, value: { MsgCall: { pkg_path: { like: escaped } } } } }] };
  const page: RawTx[] = (await query<{ getTransactions: RawTx[] | null }>(TXS, { w })).getTransactions ?? [];
  for (const t of page) {
    const calls = t.messages
      .map((m) => m.value)
      .filter((v): v is NonNullable<typeof v> => v !== null && v.__typename === "MsgCall" && inScope(v.pkg_path ?? ""))
      .map((v) => ({ caller: v.caller ?? "", pkgPath: v.pkg_path ?? "", func: v.func ?? "" }));
    if (calls.length > 0) txs.push({ hash: t.hash, height: t.block_height, index: t.index, success: t.success, calls });
  }
  const last: RawTx | undefined = page.at(-1);
  if (last === undefined) break;
  after = { height: last.block_height, index: last.index };
}

// Block times, for the months: one query per 50 heights.
const heights = [...new Set([...txs.map((t) => t.height), latest])];
const times = new Map<number, string>();
for (let i = 0; i < heights.length; i += 50) {
  const part = heights.slice(i, i + 50);
  const w = { _or: part.map((h) => ({ height: { eq: h } })) };
  const got = await query<{ getBlocks: { height: number; time: string }[] | null }>(
    `query($w: FilterBlock!) { getBlocks(where: $w, limit: 50) { height time } }`,
    { w },
  );
  for (const b of got.getBlocks ?? []) times.set(b.height, b.time);
}
const latestTime = times.get(latest);
if (latestTime === undefined) throw new Error(`no block time for the latest height ${String(latest)}`);

const team = checkTeamFile(JSON.parse(await readFile(new URL("./team-addresses.json", import.meta.url), "utf8")));
const excluded = exclusions(team, txs);
const result = count(txs, times, excluded, latestTime);

console.log(
  JSON.stringify(
    {
      network: net,
      indexer: url,
      scope: `MsgCall to ${prefix}*`,
      from,
      latestHeight: latest,
      latestTime,
      firstCall: txs[0] === undefined ? null : { height: txs[0].height, time: times.get(txs[0].height) },
      ...result,
      notCounted: {
        failedTransactions: result.everyone.failedTransactions,
        transactionsFromExcludedOnly: result.everyone.transactions - result.counted.transactions,
      },
    },
    null,
    1,
  ),
);
