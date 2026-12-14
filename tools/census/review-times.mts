// How long a package waits between its deploy and its enable, read from a
// tx-indexer. On a chain with the inert package policy (mainnet, Onyx) a
// MsgAddPackage stores code that nothing can call until a MsgEnablePackage
// names it; the enable message carries pkg_height, the height of the deploy,
// so the wait is the time between the two blocks. Read-only: GraphQL only.
//
//   node tools/census/review-times.mts [mainnet|onyx|<indexer url>] [--since <YYYY-MM-DD>] [--window <blocks>]
//
// It prints one JSON object: every enable since the date with its wait, the
// waits summarised (percentiles, and how many fell in each hour), each
// approver's share, the deploys since the date that a MsgRejectPackage
// removed, and those with neither an enable nor a reject yet. A reviewer may
// decline a package without sending a reject, so "not enabled" counts both
// packages still in review and packages refused off the chain.

import { indexer } from "./indexer.mts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : fallback;
}

const net = process.argv[2] !== undefined && !process.argv[2].startsWith("--") ? process.argv[2] : "mainnet";
const ix = indexer(net, { window: Number(arg("--window", "10000")) });
const since = arg("--since", "1970-01-01");
if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error("--since takes a date, YYYY-MM-DD");
const sinceMs = Date.parse(`${since}T00:00:00Z`);

interface EnableTx {
  hash: string;
  index: number;
  block_height: number;
  messages: { typeUrl: string; value: { __typename?: string; pkg_path?: string; pkg_height?: number; approver?: string } | null }[];
}
interface RejectTx {
  hash: string;
  index: number;
  block_height: number;
  messages: { typeUrl: string; value: { __typename?: string; pkg_path?: string } | null }[];
}
interface AddTx {
  hash: string;
  index: number;
  block_height: number;
  messages: { typeUrl: string; value: { __typename?: string; creator?: string; package?: { path: string } } | null }[];
}

const latest = await ix.latestHeight();
const enableTxs = await ix.transactions<EnableTx>(
  { success: { eq: true }, messages: { typeUrl: { eq: "enable_package" } } },
  "hash index block_height messages { typeUrl value { __typename ... on MsgEnablePackage { pkg_path pkg_height approver } } }",
  1,
  latest,
);
const rejectTxs = await ix.transactions<RejectTx>(
  { success: { eq: true }, messages: { typeUrl: { eq: "reject_package" } } },
  "hash index block_height messages { typeUrl value { __typename ... on MsgRejectPackage { pkg_path } } }",
  1,
  latest,
);
const addTxs = await ix.transactions<AddTx>(
  { success: { eq: true }, messages: { typeUrl: { eq: "add_package" } } },
  "hash index block_height messages { typeUrl value { __typename ... on MsgAddPackage { creator package { path } } } }",
  1,
  latest,
);

interface Enable { path: string; deployHeight: number; enableHeight: number; approver: string; hash: string }
const enables: Enable[] = [];
for (const t of enableTxs) {
  for (const m of t.messages) {
    const v = m.value;
    if (v?.__typename !== "MsgEnablePackage" || v.pkg_path === undefined || v.pkg_height === undefined) continue;
    enables.push({ path: v.pkg_path, deployHeight: v.pkg_height, enableHeight: t.block_height, approver: v.approver ?? "", hash: t.hash });
  }
}
interface Add { path: string; height: number; creator: string }
const adds: Add[] = [];
for (const t of addTxs) {
  for (const m of t.messages) {
    const v = m.value;
    if (v?.__typename !== "MsgAddPackage" || v.package === undefined) continue;
    adds.push({ path: v.package.path, height: t.block_height, creator: v.creator ?? "" });
  }
}

const times = await ix.times([latest, ...enables.flatMap((e) => [e.deployHeight, e.enableHeight]), ...adds.map((a) => a.height)]);
const ms = (h: number): number => {
  const t = times.get(h);
  if (t === undefined) throw new Error(`no block time for height ${String(h)}`);
  return Date.parse(t);
};
const latestMs = ms(latest);
const minutes = (a: number, b: number): number => Math.round((b - a) / 6000) / 10;

const waits = enables
  .filter((e) => ms(e.deployHeight) >= sinceMs)
  .map((e) => ({ ...e, deployed: times.get(e.deployHeight), enabled: times.get(e.enableHeight), minutes: minutes(ms(e.deployHeight), ms(e.enableHeight)) }));
const enabledPaths = new Set(enables.map((e) => e.path));
const rejectedPaths = new Set(
  rejectTxs.flatMap((t) => t.messages.flatMap((m) => (m.value?.__typename === "MsgRejectPackage" && m.value.pkg_path !== undefined ? [m.value.pkg_path] : []))),
);
const recentAdds = adds.filter((a) => ms(a.height) >= sinceMs);
const rejected = recentAdds.filter((a) => rejectedPaths.has(a.path) && !enabledPaths.has(a.path));
const waiting = recentAdds
  .filter((a) => !enabledPaths.has(a.path) && !rejectedPaths.has(a.path))
  .map((a) => ({ path: a.path, deployed: times.get(a.height), hoursSoFar: Math.round((latestMs - ms(a.height)) / 360_000) / 10 }));

function pct(xs: number[], p: number): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
}
const mins = waits.map((w) => w.minutes);
const byHour: Record<string, number> = {};
for (const m of mins) {
  const h = `${String(Math.floor(m / 60))}h-${String(Math.floor(m / 60) + 1)}h`;
  byHour[h] = (byHour[h] ?? 0) + 1;
}
const approvers: Record<string, number> = {};
for (const w of waits) approvers[w.approver] = (approvers[w.approver] ?? 0) + 1;
const hrs = waiting.map((w) => w.hoursSoFar);

console.log(JSON.stringify({
  network: net,
  indexer: ix.url,
  since,
  latestHeight: latest,
  latestTime: times.get(latest),
  enabled: {
    count: waits.length,
    minutesDeployToEnable: { min: pct(mins, 0), p10: pct(mins, 10), median: pct(mins, 50), p90: pct(mins, 90), max: pct(mins, 100) },
    byHour: Object.fromEntries(Object.entries(byHour).sort((a, b) => parseInt(a[0]) - parseInt(b[0]))),
    approvers,
  },
  deployed: recentAdds.length,
  rejected: { count: rejected.length, paths: rejected.map((a) => a.path) },
  notEnabled: {
    count: waiting.length,
    hoursSinceDeploy: { median: pct(hrs, 50), p90: pct(hrs, 90), max: pct(hrs, 100) },
  },
  enables: waits.map(({ path, deployed, enabled, minutes: m, approver, hash }) => ({ path, deployed, enabled, minutes: m, approver, hash })),
  waiting,
}, null, 1));
