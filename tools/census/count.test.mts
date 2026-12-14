// node --test tools/census/count.test.mts

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTeamFile, count, exclusions, type CallTx, type TeamFile } from "./count.mts";

const W = "gno.land/r/nym-warren001/world/v1";
const S = "gno.land/r/nym-warren001/stewards/v1";
// Valid bech32-shaped addresses (the census checks the shape, not the checksum).
const TEAM = "g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s";
const ALICE = "g1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const BOB = "g1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
const BOT = "g1zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz";

const team: TeamFile = { addresses: [{ address: TEAM, role: "deploy key" }], declaredAI: [] };

let n = 0;
function tx(height: number, caller: string, path: string, func = "Do", success = true): CallTx {
  n++;
  return { hash: `h${String(n)}`, height, index: 0, success, calls: [{ caller, pkgPath: path, func }] };
}

const times = new Map<number, string>([
  [10, "2026-12-14T00:00:00Z"],
  [20, "2026-12-20T00:00:00Z"],
  [30, "2027-01-05T00:00:00Z"],
  [40, "2027-02-10T00:00:00Z"],
]);

test("team, failed and declared AI calls are left out; months and the last 30 days are distinct callers", () => {
  const txs = [
    tx(10, TEAM, W, "SetListed"),
    tx(10, ALICE, W, "Join"),
    tx(20, ALICE, W),
    tx(20, BOB, W, "Do", false), // failed: not counted anywhere but failedTransactions
    tx(20, BOT, W, "DeclareResident"),
    tx(30, BOT, W),
    tx(30, BOB, W, "Join"),
    tx(40, BOB, W),
    tx(40, TEAM, S, "Propose"),
  ];
  const ex = exclusions(team, txs);
  assert.equal(ex.get(TEAM), "team: deploy key");
  assert.match(ex.get(BOT) ?? "", /declared AI on chain/);
  const c = count(txs, times, ex, "2027-02-10T00:00:00Z");
  assert.deepEqual(c.everyone, { transactions: 8, uniqueAddresses: 4, failedTransactions: 1 });
  assert.equal(c.counted.transactions, 4);
  assert.equal(c.counted.uniqueAddresses, 2);
  assert.deepEqual(c.counted.monthlyActiveAddresses, { "2026-12": 1, "2027-01": 1, "2027-02": 1 });
  assert.deepEqual(c.counted.transactionsByMonth, { "2026-12": 2, "2027-01": 1, "2027-02": 1 });
  // The 30 days before 10 Feb start on 11 Jan: only bob's call of 10 Feb is inside.
  assert.equal(c.counted.activeLast30Days, 1);
  assert.deepEqual(c.perRealm[S], { everyone: { transactions: 1, uniqueAddresses: 1 }, counted: { transactions: 0, uniqueAddresses: 0 } });
  assert.deepEqual(c.perRealm[W]?.counted, { transactions: 4, uniqueAddresses: 2 });
  assert.deepEqual(
    c.excluded.map((e) => [e.address, e.transactions]),
    [
      [TEAM, 2],
      [BOT, 2],
    ],
  );
});

test("a DeclareResident outside a world, or one that failed, excludes nobody", () => {
  const txs = [tx(10, ALICE, "gno.land/r/someone/room/v1", "DeclareResident"), tx(10, BOB, W, "DeclareResident", false)];
  assert.equal(exclusions(team, txs).size, 1);
});

test("a transaction with two calls counts once", () => {
  const two: CallTx = {
    hash: "two",
    height: 10,
    index: 0,
    success: true,
    calls: [
      { caller: ALICE, pkgPath: W, func: "Do" },
      { caller: ALICE, pkgPath: W, func: "Do" },
    ],
  };
  const c = count([two], times, new Map(), "2026-12-14T00:00:00Z");
  assert.equal(c.counted.transactions, 1);
  assert.equal(c.perRealm[W]?.counted.transactions, 1);
});

test("the team file must hold lower-case g1 addresses", () => {
  assert.throws(() => checkTeamFile({ addresses: [{ address: "G1ABC", role: "x" }], declaredAI: [] }), /not a lower-case g1 address/);
  assert.throws(() => checkTeamFile({ addresses: [] }), /want/);
  assert.doesNotThrow(() => checkTeamFile(team));
});

test("the published team file is valid", async () => {
  const { readFile } = await import("node:fs/promises");
  const file = checkTeamFile(JSON.parse(await readFile(new URL("./team-addresses.json", import.meta.url), "utf8")));
  assert.ok(file.addresses.some((a) => a.address === TEAM));
});
