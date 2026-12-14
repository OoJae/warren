// What each typed read of a Warren player costs another realm, measured in
// transactions on a local chain with the Warren launched and seeded:
//
//   WARREN_RPC_PORT=34557 WARREN_WEB_PORT=9935 WARREN_KEYS_DIR=<dir> npm run node:dev -w @warren/web
//   node tools/reads/measure.mts http://127.0.0.1:34557 <dir> [out.json]
//
// It deploys passport/v1, the Registry and three fixtures (the lookalike room,
// the readgas rig and the stargazers importer) with gnodev's test1 key,
// recording each deploy's gas and storage deposit,
// lists the lookalike room and digs both rooms in from the Portal Hall, then makes
// three more players: heavy (24 ordinary items), mimicked (22 items, five
// flags and resident fields written to look like the world's JSON) and
// wanderer (the Star Chart, then every room with flags). For every seeded
// and new player it asks each question through readgas.Ask, one
// transaction each, and records the gas used. It then has each player sign
// the Registry for the Observatory and for every other room they solved
// (the ones they did not solve are refused), measures the Registry's read,
// lets the stargazers in, and times each passport question as a free query. Dev chains only: it signs
// with test1 and the players' keys in <dir>. Run it again on the same chain
// and it skips what is done, except the measurements.

import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type CallResult, type ChainEnv, LAUNCH_KEY, addKey, call, makeEnv, mustCall, propose, qeval, repoRoot, rpcCall, sendCoins,
} from "../../web/e2e/support/chain.ts";

const NS = "gno.land/r/nym-warren001";
const PASSPORT = `${NS}/passport/v1`;
const REGISTRY = `${NS}/rooms/registry/v1`;
const READGAS = `${NS}/fixtures/readgas/v1`;
const STARGAZERS = `${NS}/fixtures/stargazers/v1`;
const OBSERVATORY = `${NS}/rooms/observatory/v1`;
const PACKAGES: readonly [string, string][] = [
  [PASSPORT, "gno/r/nym-warren001/passport/v1"],
  [REGISTRY, "gno/r/nym-warren001/rooms/registry/v1"],
  [`${NS}/fixtures/lookalike/v1`, "gno/r/nym-warren001/fixtures/lookalike/v1"],
  [READGAS, "gno/r/nym-warren001/fixtures/readgas/v1"],
  [STARGAZERS, "gno/r/nym-warren001/fixtures/stargazers/v1"],
];
const QUESTIONS = ["none", "owner", "json", "joined", "name", "solves", "solved", "solved-no", "holds", "holds-no", "both", "rooms"] as const;
const GAS = 400_000_000;

const [rpc, keysDir, outFile] = process.argv.slice(2);
if (!rpc || !keysDir) {
  console.error("usage: node tools/reads/measure.mts <rpc-url> <keys-dir> [out.json]");
  process.exit(2);
}
const env: ChainEnv = await makeEnv(Number(new URL(rpc).port), keysDir);

interface AbciResult { response: { ResponseBase: { Error: unknown; Data: string | null; Log: string } } }
async function abci(path: string, data: string): Promise<{ ok: boolean; data: string; log: string }> {
  const r = await rpcCall<AbciResult>(env.rpc, "abci_query", { path, data: Buffer.from(data).toString("base64") });
  const rb = r.response.ResponseBase;
  return { ok: !rb.Error, data: Buffer.from(rb.Data ?? "", "base64").toString(), log: rb.Log };
}
/** A free query: the first result of expr, as gnokey's vm/qeval prints it. */
async function query(expr: string): Promise<string> {
  const r = await abci("vm/qeval", expr);
  if (!r.ok) throw new Error(`query ${expr}: ${r.log.slice(0, 300)}`);
  return r.data;
}
const exists = async (pkg: string): Promise<boolean> => (await abci("vm/qfile", pkg)).ok;
const roomJSON = async (slug: string): Promise<{ listed: boolean; exits: { dir: string }[] } | null> =>
  JSON.parse(await qeval(env.rpc, `RoomJSON(${JSON.stringify(slug)})`)) as { listed: boolean; exits: { dir: string }[] } | null;

/** The value a call returned, from gnokey's output: ("yes" string). */
const answer = (r: CallResult): string => /\("((?:[^"\\]|\\.)*)" string\)/u.exec(r.out)?.[1] ?? "";
const stored = (r: CallResult): number => Number(/STORAGE DELTA:\s+(-?\d+)/u.exec(r.out)?.[1] ?? "0");
const fee = (out: string): number => Number(/STORAGE FEE:\s+(-?\d+)ugnot/u.exec(out)?.[1] ?? "0");

/** gnokey maketx addpkg, keeping its output (chain.ts's addPackage drops it). */
function addpkg(pkg: string, dir: string): Promise<string> {
  const args = [
    "maketx", "addpkg", "-pkgpath", pkg, "-pkgdir", dir, "-gas-fee", "1000000ugnot", "-gas-wanted", "500000000",
    "-max-deposit", "50000000ugnot", "-broadcast", "-chainid", env.chainId, "-remote", env.rpc.replace(/^https?:\/\//u, ""),
    "-insecure-password-stdin", "-home", env.keysHome, LAUNCH_KEY,
  ];
  return new Promise((ok, fail) => {
    const child = execFile(env.gnokey, args, { timeout: 120_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
      const out = `${stdout}${stderr}`;
      if (err || out.includes("--= Error =--")) fail(new Error(`addpkg ${pkg}: ${out.slice(0, 600)}`));
      else ok(out);
    });
    child.stdin?.end("\n");
  });
}

// --- the packages, the rooms' ways in --------------------------------------
const deploys: { pkg: string; gas: number; stored: number; fee: number }[] = [];
for (const [pkg, dir] of PACKAGES) {
  if (await exists(pkg)) continue;
  const out = await addpkg(pkg, join(repoRoot, dir));
  deploys.push({ pkg, gas: Number(/GAS USED:\s+(\d+)/u.exec(out)?.[1] ?? "0"), stored: Number(/STORAGE DELTA:\s+(-?\d+)/u.exec(out)?.[1] ?? "0"), fee: fee(out) });
}
if ((await roomJSON("lookalike"))?.listed !== true) await propose(env, "list", "lookalike", "Measuring: list the lookalike fixture.");
const hall = await roomJSON("portalhall");
for (const [dir, to] of [["glass", "lookalike"], ["ledger", "registry"]] as const) {
  if (hall?.exits.some((e) => e.dir === dir) !== true) await mustCall(env, LAUNCH_KEY, "Dig", ["portalhall", dir, to, "out"], { maxDeposit: "3000000ugnot" });
}

// --- the players -------------------------------------------------------------
interface Player { name: string; key: string; address: string }
const players = JSON.parse(await readFile(join(keysDir, "players.json"), "utf8")) as Player[];
const doAs = async (p: Player, ...commands: string[]): Promise<string> => {
  let out = "";
  for (const c of commands) out = (await mustCall(env, p.key, "Do", [c], { gas: 80_000_000, maxDeposit: "1000000ugnot" })).out;
  return out;
};
const made: Record<string, (p: Player) => Promise<void>> = {
  heavy: async (p) => {
    await doAs(p, "s", "s", "glass");
    for (let i = 0; i < 24; i++) await doAs(p, "buy");
  },
  mimicked: async (p) => {
    await doAs(p, "s", "s", "glass");
    for (let i = 0; i < 22; i++) await doAs(p, `forge ${String(i)}`);
    for (let i = 0; i < 5; i++) await doAs(p, `mark ${String(i)}`);
    await doAs(p, "mimic");
    await mustCall(env, p.key, "DeclareResident", ["", "llm", `","solves":9,"progress":[{"room":"`, `"}],"x":{"serial":1,"kind":"lens"`]);
  },
  wanderer: async (p) => {
    await doAs(p, "s", "e", "answer star", "w", "w", "assemble lens", "e", "e");
    const bearing = /bearing (\d{4})/u.exec(await doAs(p, "read atlas"))?.[1] ?? "";
    await doAs(p, "u", `dial ${bearing} on telescope`, "d", "w", "s", "east", "west", "west", "east", "mirror", "back", "glass");
    for (let i = 0; i < 5; i++) await doAs(p, `mark ${String(i)}`);
    await doAs(p, "out", "ledger", "out");
  },
};
for (const [name, play] of Object.entries(made)) {
  if (players.some((p) => p.name === name)) continue;
  const address = await addKey(env, name);
  await sendCoins(env, LAUNCH_KEY, address, 50_000_000);
  await mustCall(env, name, "Join", [name], { maxDeposit: "500000ugnot" });
  const p = { name, key: name, address };
  await play(p);
  players.push(p);
  await writeFile(join(keysDir, "players.json"), JSON.stringify(players, null, 2));
}

// --- the questions, one transaction each -------------------------------------
interface Row { player: string; bytes: number; gas: Record<string, number>; answers: Record<string, string> }
const rows: Row[] = [];
for (const p of players) {
  const row: Row = { player: p.name, bytes: 0, gas: {}, answers: {} };
  for (const q of QUESTIONS) {
    const r = await mustCall(env, LAUNCH_KEY, "Ask", [q, p.address], { pkg: READGAS, gas: GAS });
    row.gas[q] = r.gasUsed;
    row.answers[q] = answer(r);
  }
  row.bytes = Number(row.answers["json"]);
  rows.push(row);
}

// --- the Registry: sign, read, and the importer's gate --------------------------
interface Extra { player: string; what: string; gas: number; stored: number; fee: number; out: string }
const extra: Extra[] = [];
const note = (player: string, what: string, r: CallResult): void => {
  extra.push({ player, what, gas: r.gasUsed, stored: stored(r), fee: fee(r.out), out: r.ok ? answer(r) : (/Data: (.*)/u.exec(r.out)?.[1] ?? r.out.slice(0, 200)) });
};
const sign = (p: Player, room: string): Promise<CallResult> => call(env, p.key, "Sign", [room], { pkg: REGISTRY, gas: GAS, maxDeposit: "3000000ugnot" });
const short = (path: string): string => path.replace(`${NS}/`, "");
for (const p of players) {
  const solved = (rows.find((r) => r.player === p.name)?.answers["rooms"] ?? "").split(" ").filter(Boolean);
  for (const room of [OBSERVATORY, ...solved.filter((s) => s !== OBSERVATORY)]) note(p.name, `registry.Sign(${short(room)})`, await sign(p, room));
  note(p.name, "registry.Solved (readgas)", await mustCall(env, LAUNCH_KEY, "Ask", ["registry", p.address], { pkg: READGAS, gas: GAS }));
  note(p.name, "stargazers.Enter", await call(env, p.key, "Enter", [], { pkg: STARGAZERS, gas: GAS, maxDeposit: "1000000ugnot" }));
  note(p.name, "stargazers.EnterSigned", await call(env, p.key, "EnterSigned", [], { pkg: STARGAZERS, gas: GAS, maxDeposit: "1000000ugnot" }));
}
const last = players.at(-1);
if (last) {
  note(last.name, `registry.Sign(${short(OBSERVATORY)}) again`, await sign(last, OBSERVATORY));
  note(last.name, "registry.Erase", await mustCall(env, last.key, "Erase", [], { pkg: REGISTRY, gas: GAS }));
  note(last.name, `registry.Sign(${short(OBSERVATORY)}) after Erase`, await sign(last, OBSERVATORY));
}

// --- free queries --------------------------------------------------------------
const timings: { player: string; expr: string; ms: number; out: string }[] = [];
for (const p of players) {
  for (const expr of [`Joined("${p.address}")`, `Solved("${p.address}","${OBSERVATORY}")`, `Holds("${p.address}","${OBSERVATORY}","chart")`]) {
    const t0 = performance.now();
    const out = await query(`${PASSPORT}.${expr}`);
    timings.push({ player: p.name, expr, ms: Math.round(performance.now() - t0), out: out.trim() });
  }
}

// --- the report ----------------------------------------------------------------
const m = (g: number | undefined): string => (g === undefined ? "" : `${(g / 1e6).toFixed(2)}M`);
let md = "| Package | Deploy gas | Stored (B) | Deposit (ugnot) |\n|---|---:|---:|---:|\n";
for (const d of deploys) md += `| ${d.pkg} | ${m(d.gas)} | ${String(d.stored)} | ${String(d.fee)} |\n`;
md += `\n| Player | Record (B) | ${QUESTIONS.join(" | ")} |\n|---|---:|${QUESTIONS.map(() => "---:").join("|")}|\n`;
for (const r of rows) md += `| ${r.player} | ${String(r.bytes)} | ${QUESTIONS.map((q) => `${m(r.gas[q])} (${r.answers[q] ?? ""})`).join(" | ")} |\n`;
md += "\n| Player | Call | Gas | Stored (B) | Deposit (ugnot) | Answer |\n|---|---|---:|---:|---:|---|\n";
for (const e of extra) md += `| ${e.player} | ${e.what} | ${m(e.gas)} | ${String(e.stored)} | ${String(e.fee)} | ${e.out.replace(/\|/gu, "/")} |\n`;
md += "\n| Player | Query | ms | Answer |\n|---|---|---:|---|\n";
for (const t of timings) md += `| ${t.player} | ${t.expr.replace(/g1[a-z0-9]{38}/u, "…")} | ${String(t.ms)} | ${t.out} |\n`;
console.log(md);
if (outFile) await writeFile(outFile, JSON.stringify({ rpc, deploys, rows, extra, timings }, null, 2));
