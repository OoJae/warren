// node --test tools/census/count.test.mts

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTeamFile, count, exclusions, GUEST_MEMO, importers, namespaceImports, releases, type CallTx, type TeamFile } from "./count.mts";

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

test("a guest pass pool account is left out by its memo, in every transaction it signed; a look-alike memo is not", () => {
  const POOL = "g1pppppppppppppppppppppppppppppppppppppp";
  const txs: CallTx[] = [
    { ...tx(10, POOL, W, "Join"), memo: GUEST_MEMO },
    tx(20, POOL, W), // no memo on this one: the address is out all the same
    { ...tx(20, ALICE, W), memo: "warren guest pass" },
    { ...tx(30, BOB, W, "Do", false), memo: ` ${GUEST_MEMO} ` }, // failed, padded: still the pool's
  ];
  const ex = exclusions(team, txs);
  assert.match(ex.get(POOL) ?? "", /guest pass pool: memo .* at height 10/);
  assert.match(ex.get(BOB) ?? "", /guest pass pool/);
  assert.equal(ex.has(ALICE), false);
  const c = count(txs, times, ex, "2027-01-05T00:00:00Z");
  assert.equal(c.counted.transactions, 1);
  assert.equal(c.counted.uniqueAddresses, 1);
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

test("import specs are found in a block, alone, named, dotted and blank; mentions in text are not", () => {
  const body = [
    "package gate",
    "",
    'import "gno.land/p/nym-warren001/kit/v1"',
    "",
    "import (",
    '\t"strings"',
    '\tworld "gno.land/r/nym-warren001/world/v1"',
    '\t_ "gno.land/p/nym-warren001/scene/v1"',
    '\t. "gno.land/p/nym-warren001/kit/v1"',
    ")",
    "",
    '// see "gno.land/r/nym-warren001/stewards/v1" for listing',
    'const note = "gno.land/r/nym-warren001/world/v2"',
  ].join("\n");
  assert.deepEqual(namespaceImports(body, "nym-warren001"), [
    "gno.land/p/nym-warren001/kit/v1",
    "gno.land/p/nym-warren001/scene/v1",
    "gno.land/r/nym-warren001/world/v1",
  ]);
  assert.deepEqual(namespaceImports('import "gno.land/r/nym-warren0012/x"', "nym-warren001"), []);
});

test("importers are packages outside the namespace; the team's are marked", () => {
  const src = (p: string) => [{ name: "room.gno", body: `package r\n\nimport world "${p}"\n` }];
  const deploys = [
    { path: "gno.land/r/nym-warren001/rooms/commons/v1", creator: TEAM, height: 5, files: src(W) },
    { path: "gno.land/r/alice/lantern/v1", creator: ALICE, height: 6, files: src(W) },
    { path: "gno.land/r/team/twin/v1", creator: TEAM, height: 7, files: src(W) },
    { path: "gno.land/r/bob/readme/v1", creator: BOB, height: 8, files: [{ name: "README.md", body: `import "${W}"` }] },
  ];
  const got = importers(deploys, "nym-warren001", team);
  assert.deepEqual(
    got.map((i) => [i.path, i.team, i.imports]),
    [
      ["gno.land/r/alice/lantern/v1", false, [W]],
      ["gno.land/r/team/twin/v1", true, [W]],
    ],
  );
});

test("releases: live at enable on an inert chain, at deploy without one; spikes and parked packages are not releases", () => {
  const deploys = [
    { path: "gno.land/p/nym-warren001/spike/kit/v1", creator: TEAM, height: 10, files: [] },
    { path: "gno.land/p/nym-warren001/kit/v1", creator: TEAM, height: 20 },
    { path: "gno.land/p/nym-warren001/kit/v1", creator: TEAM, height: 21 }, // a second deploy of a path is not a release
    { path: W, creator: TEAM, height: 20 },
    { path: "gno.land/r/nym-warren001/rooms/new/v1", creator: TEAM, height: 30 },
    { path: "gno.land/r/alice/lantern/v1", creator: ALICE, height: 30 },
  ];
  const enables = [
    { path: "gno.land/p/nym-warren001/spike/kit/v1", height: 10 },
    { path: "gno.land/p/nym-warren001/kit/v1", height: 20 },
    { path: W, height: 30 },
  ];
  const inert = releases(deploys, enables, times, "nym-warren001");
  assert.deepEqual(
    inert.packages.map((p) => [p.path, p.liveHeight, p.spike]),
    [
      ["gno.land/p/nym-warren001/spike/kit/v1", 10, true],
      ["gno.land/p/nym-warren001/kit/v1", 20, false],
      [W, 30, false],
      ["gno.land/r/nym-warren001/rooms/new/v1", null, false],
    ],
  );
  assert.deepEqual(inert.byMonth, { "2026-12": 1, "2027-01": 1 });
  const open = releases(deploys, [], times, "nym-warren001");
  assert.deepEqual(open.byMonth, { "2026-12": 2, "2027-01": 1 });
});
