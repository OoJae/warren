// The census: unique addresses, transactions that call the project's realms
// directly, and monthly active addresses, read from a tx-indexer, with the
// team's own addresses and declared AI left out; and the project's package
// releases by month and the packages of other namespaces that import it.
// Read-only: it sends nothing but GraphQL queries.
//
//   node tools/census/census.mts [onyx|mainnet|<indexer url>] [--prefix <path prefix>] [--from <height>] [--window <blocks>]
//
// It prints one JSON object. The rules are in count.mts; docs/retention.md
// says what each number is for and how to read it.

import { readFile } from "node:fs/promises";
import { checkTeamFile, count, exclusions, importers, releases, type CallTx, type Deploy, type Enable } from "./count.mts";
import { indexer } from "./indexer.mts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : fallback;
}

const net = process.argv[2] !== undefined && !process.argv[2].startsWith("--") ? process.argv[2] : "onyx";
const ix = indexer(net, { window: Number(arg("--window", "10000")) });
const prefix = arg("--prefix", "gno.land/r/nym-warren001/");
const from = Number(arg("--from", "1"));
if (!/^gno\.land\/r\/[a-z0-9_-]+\/[a-z0-9_./-]*$/.test(prefix)) throw new Error(`--prefix must be a realm path prefix such as gno.land/r/nym-warren001/`);
// The namespace, for packages: gno.land/p/<ns>/ and gno.land/r/<ns>/.
const ns = prefix.split("/")[2]!;
const nsRe = ns.replace(/[.]/g, "\\.");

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
  memo: string;
  messages: { typeUrl: string; value: { __typename?: string; caller?: string; pkg_path?: string; func?: string } | null }[];
}

const latest = await ix.latestHeight();
const raw = await ix.transactions<RawTx>(
  { messages: { typeUrl: { eq: "exec" }, value: { MsgCall: { pkg_path: { like: escaped } } } } },
  "hash index success block_height memo messages { typeUrl value { __typename ... on MsgCall { caller pkg_path func } } }",
  from,
  latest,
);
const txs: CallTx[] = [];
for (const t of raw) {
  const calls = t.messages
    .map((m) => m.value)
    .filter((v): v is NonNullable<typeof v> => v !== null && v.__typename === "MsgCall" && inScope(v.pkg_path ?? ""))
    .map((v) => ({ caller: v.caller ?? "", pkgPath: v.pkg_path ?? "", func: v.func ?? "" }));
  if (calls.length > 0) txs.push({ hash: t.hash, height: t.block_height, index: t.index, success: t.success, memo: t.memo, calls });
}

// Packages: the namespace's deploys and enables, and deploys elsewhere whose
// files mention a path in it (importers() then reads the import specs).
interface AddTx {
  block_height: number;
  index: number;
  messages: { value: { __typename?: string; creator?: string; package?: { path: string; files?: { name: string; body: string }[] } } | null }[];
}
interface EnableTx {
  block_height: number;
  index: number;
  messages: { value: { __typename?: string; pkg_path?: string } | null }[];
}
const deploysOf = (list: AddTx[]): Deploy[] =>
  list.flatMap((t) =>
    t.messages.flatMap((m) =>
      m.value?.__typename === "MsgAddPackage" && m.value.package !== undefined
        ? [{ path: m.value.package.path, creator: m.value.creator ?? "", height: t.block_height, ...(m.value.package.files ? { files: m.value.package.files } : {}) }]
        : [],
    ),
  );
const ownDeploys = deploysOf(
  await ix.transactions<AddTx>(
    { success: { eq: true }, messages: { typeUrl: { eq: "add_package" }, value: { MsgAddPackage: { package: { path: { like: `^gno\\.land/[pr]/${nsRe}/` } } } } } },
    "block_height index messages { value { __typename ... on MsgAddPackage { creator package { path } } } }",
    1,
    latest,
  ),
);
const enables: Enable[] = (
  await ix.transactions<EnableTx>(
    { success: { eq: true }, messages: { typeUrl: { eq: "enable_package" } } },
    "block_height index messages { value { __typename ... on MsgEnablePackage { pkg_path } } }",
    1,
    latest,
  )
).flatMap((t) => t.messages.flatMap((m) => (m.value?.__typename === "MsgEnablePackage" && m.value.pkg_path ? [{ path: m.value.pkg_path, height: t.block_height }] : [])));
const mentioning = deploysOf(
  await ix.transactions<AddTx>(
    { success: { eq: true }, messages: { typeUrl: { eq: "add_package" }, value: { MsgAddPackage: { package: { files: { body: { like: `"gno\\.land/[pr]/${nsRe}/` } } } } } } },
    "block_height index messages { value { __typename ... on MsgAddPackage { creator package { path files { name body } } } } }",
    1,
    latest,
  ),
);

// Block times, for the months.
const times = await ix.times([
  ...txs.map((t) => t.height),
  ...ownDeploys.map((d) => d.height),
  ...enables.filter((e) => e.path.includes(`/${ns}/`)).map((e) => e.height),
  ...mentioning.map((d) => d.height),
  latest,
]);
const latestTime = times.get(latest);
if (latestTime === undefined) throw new Error(`no block time for the latest height ${String(latest)}`);

const team = checkTeamFile(JSON.parse(await readFile(new URL("./team-addresses.json", import.meta.url), "utf8")));
const excluded = exclusions(team, txs);
const result = count(txs, times, excluded, latestTime);
const rel = releases(ownDeploys, enables, times, ns);
const imp = importers(mentioning, ns, team);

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
      packages: {
        scope: `gno.land/p/${ns}/ and gno.land/r/${ns}/`,
        policy: enables.length > 0 ? "inert: live when enabled" : "no enables seen: live when deployed",
        deployed: rel.packages.length,
        live: rel.packages.filter((p) => p.liveHeight !== null).length,
        releasesByMonth: rel.byMonth,
        paths: rel.packages.map((p) => ({
          path: p.path,
          deployed: times.get(p.deployHeight),
          live: p.liveHeight === null ? null : times.get(p.liveHeight),
          spike: p.spike,
        })),
      },
      importers: {
        count: imp.length,
        outsideTheTeam: imp.filter((i) => !i.team).length,
        packages: imp.map((i) => ({ ...i, time: times.get(i.height) ?? null })),
      },
    },
    null,
    1,
  ),
);
