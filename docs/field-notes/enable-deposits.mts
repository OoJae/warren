// Where the storage deposit lands under the inert package policy, read from
// a tx-indexer: for each MsgAddPackage and MsgEnablePackage under a
// namespace, the gas the transaction used, the max_deposit stamped at submit
// and the StorageDeposit events the transaction emitted. On Onyx the deposits
// appear only on the enables, charged against the ceiling the deploy stamped
// (gno v1.8.1: gno.land/pkg/sdk/vm/keeper_inert.go, EnablePackage, the
// processStorageDeposit call). Read-only: GraphQL queries, nothing signed.
//
//   node docs/field-notes/enable-deposits.mts <onyx|mainnet|indexer url> <namespace> <from height> [to height]
//   node docs/field-notes/enable-deposits.mts onyx nym-warren001 1836000 1842200
//
// The heights bound the walk; Warren's Onyx launch is blocks 1,836,941 to
// 1,842,225.

import { indexer } from "../../tools/census/indexer.mts";

const [net, ns, fromArg, toArg] = process.argv.slice(2);
if (!net || !ns || !fromArg || !/^[a-z0-9_-]+$/.test(ns)) {
  console.error("usage: node docs/field-notes/enable-deposits.mts <onyx|mainnet|indexer url> <namespace> <from height> [to height]");
  process.exit(2);
}
const ix = indexer(net);
const from = Number(fromArg);
const to = toArg === undefined ? await ix.latestHeight() : Number(toArg);
if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) throw new Error("heights must be whole numbers, from <= to");

interface Tx {
  hash: string;
  index: number;
  block_height: number;
  gas_used: number;
  messages: { typeUrl: string; value: { pkg_path?: string; creator?: string; max_deposit?: string; package?: { path: string } } | null }[];
  response: { events: { pkg_path?: string; bytes_delta?: number; fee_delta?: { denom: string; amount: number } }[] };
}
const fields = `hash index block_height gas_used
  messages { typeUrl value { ... on MsgEnablePackage { pkg_path } ... on MsgAddPackage { creator max_deposit package { path } } } }
  response { events { ... on StorageDepositEvent { pkg_path bytes_delta fee_delta { denom amount } } } }`;
const nsLike = `^gno\\.land/[pr]/${ns}/`;
const adds = await ix.transactions<Tx>(
  { success: { eq: true }, messages: { typeUrl: { eq: "add_package" }, value: { MsgAddPackage: { package: { path: { like: nsLike } } } } } },
  fields, from, to,
);
const enables = await ix.transactions<Tx>(
  { success: { eq: true }, messages: { typeUrl: { eq: "enable_package" }, value: { MsgEnablePackage: { pkg_path: { like: nsLike } } } } },
  fields, from, to,
);

const rows = [...adds, ...enables].sort((a, b) => a.block_height - b.block_height || a.index - b.index).map((t) => {
  const m = t.messages[0]!;
  const deposits = t.response.events.filter((e) => e.bytes_delta !== undefined);
  return {
    msg: m.typeUrl,
    height: t.block_height,
    path: m.value?.pkg_path ?? m.value?.package?.path ?? "",
    gasUsed: t.gas_used,
    maxDeposit: m.value?.max_deposit ?? null,
    deposits: deposits.map((d) => ({ realm: d.pkg_path, bytes: d.bytes_delta, ugnot: d.fee_delta?.amount })),
  };
});
const sum = (msg: string): { bytes: number; ugnot: number } => {
  let bytes = 0, ugnot = 0;
  for (const r of rows) if (r.msg === msg) for (const d of r.deposits) { bytes += d.bytes ?? 0; ugnot += d.ugnot ?? 0; }
  return { bytes, ugnot };
};
console.log(JSON.stringify({
  indexer: ix.url,
  at: new Date().toISOString(),
  namespace: ns,
  heights: [from, to],
  depositOnAddPackage: sum("add_package"),
  depositOnEnablePackage: sum("enable_package"),
  rows,
}, null, 1));
