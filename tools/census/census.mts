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
import { indexer } from "./indexer.mts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : fallback;
}

const net = process.argv[2] !== undefined && !process.argv[2].startsWith("--") ? process.argv[2] : "onyx";
const ix = indexer(net);
const prefix = arg("--prefix", "gno.land/r/nym-warren001/");
const from = Number(arg("--from", "1"));
if (!/^gno\.land\/r\/[a-z0-9_./-]+$/.test(prefix)) throw new Error(`--prefix must be a realm path prefix such as gno.land/r/nym-warren001/`);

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

const latest = await ix.latestHeight();
const raw = await ix.transactions<RawTx>(
  { messages: { typeUrl: { eq: "exec" }, value: { MsgCall: { pkg_path: { like: escaped } } } } },
  "hash index success block_height messages { typeUrl value { __typename ... on MsgCall { caller pkg_path func } } }",
  from,
  latest,
);
const txs: CallTx[] = [];
for (const t of raw) {
  const calls = t.messages
    .map((m) => m.value)
    .filter((v): v is NonNullable<typeof v> => v !== null && v.__typename === "MsgCall" && inScope(v.pkg_path ?? ""))
    .map((v) => ({ caller: v.caller ?? "", pkgPath: v.pkg_path ?? "", func: v.func ?? "" }));
  if (calls.length > 0) txs.push({ hash: t.hash, height: t.block_height, index: t.index, success: t.success, calls });
}

// Block times, for the months.
const times = await ix.times([...txs.map((t) => t.height), latest]);
const latestTime = times.get(latest);
if (latestTime === undefined) throw new Error(`no block time for the latest height ${String(latest)}`);

const team = checkTeamFile(JSON.parse(await readFile(new URL("./team-addresses.json", import.meta.url), "utf8")));
const excluded = exclusions(team, txs);
const result = count(txs, times, excluded, latestTime);

console.log(
  JSON.stringify(
    {
      network: net,
      indexer: ix.url,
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
