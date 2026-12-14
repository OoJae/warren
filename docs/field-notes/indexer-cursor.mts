// A tx-indexer answers a height-and-index cursor with nothing when the same
// `where` filters on a message: the query behind note 10 of
// docs/field-notes.md. It reads the first page of enables in a window, then
// asks for the next page five ways. Read-only: GraphQL queries only.
//
//   node docs/field-notes/indexer-cursor.mts [onyx|mainnet|<indexer url>] [window start] [window end]
//   node docs/field-notes/indexer-cursor.mts onyx 1710001 1720000
//
// The window needs more than 100 enables for a second page to exist.

import { indexer } from "../../tools/census/indexer.mts";

const [net = "onyx", loArg = "1710001", hiArg = "1720000"] = process.argv.slice(2);
const ix = indexer(net);
const lo = Number(loArg), hi = Number(hiArg);
type T = { hash: string; block_height: number; index: number };
const q = `query($w: FilterTransaction!) { getTransactions(where: $w, order: {heightAndIndex: ASC}, limit: 100) { hash block_height index } }`;
const rows = async (w: unknown): Promise<T[]> => (await ix.query<{ getTransactions: T[] | null }>(q, { w })).getTransactions ?? [];
const msg = { messages: { typeUrl: { eq: "enable_package" } } };
const ok = { success: { eq: true } };
const below = { block_height: { lt: hi + 1 } };

const first = await rows({ _and: [{ block_height: { gt: lo - 1 } }, below, ok, msg] });
const last = first.at(-1);
if (first.length < 100 || last === undefined) {
  console.log(`window ${String(lo)}-${String(hi)} has ${String(first.length)} enables: pick one with more than 100`);
  process.exit(1);
}
const H = last.block_height, I = last.index;
const cursor = { _or: [{ block_height: { gt: H } }, { _and: [{ block_height: { eq: H } }, { index: { gt: I } }] }] };
const all = (await ix.query<{ getTransactions: T[] | null }>(
  `query($w: FilterTransaction!) { getTransactions(where: $w, order: {heightAndIndex: ASC}, limit: 10000) { hash block_height index } }`,
  { w: { _and: [{ block_height: { gt: lo - 1 } }, below, ok, msg] } },
)).getTransactions ?? [];
console.log(JSON.stringify({
  indexer: ix.url,
  at: new Date().toISOString(),
  window: [lo, hi],
  firstPage: { rows: first.length, last: { height: H, index: I } },
  enablesInWindow: all.length,
  nextPage: {
    "_or cursor, success, message filter": (await rows({ _and: [cursor, below, ok, msg] })).length,
    "_or cursor, message filter only": (await rows({ _and: [cursor, below, msg] })).length,
    "_or cursor, success only (any message)": (await rows({ _and: [cursor, below, ok] })).length,
    "_or of the gt branch alone, success, message filter": (await rows({ _and: [{ _or: [{ block_height: { gt: H } }] }, below, ok, msg] })).length,
    "height > H, success, message filter": (await rows({ _and: [{ block_height: { gt: H } }, below, ok, msg] })).length,
  },
}, null, 1));
