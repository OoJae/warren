// What each typed read of a Warren player costs another realm, measured in
// transactions on a local chain with the Warren launched and seeded:
//
//   WARREN_RPC_PORT=34557 WARREN_WEB_PORT=9935 WARREN_KEYS_DIR=<dir> npm run node:dev -w @warren/web
//   node tools/reads/measure.mts http://127.0.0.1:34557 <dir> [out.json]
//
// It deploys passport/v1, the Registry and three fixtures (the lookalike
// room, the readgas rig and the stargazers importer) with gnodev's test1
// key, without their test files as `tools/deploy.sh -T` sends them, and
// records each deploy's gas and storage deposit, and the gas it simulates
// with the test files included. It lists the lookalike room and digs both
// rooms in from the Portal Hall, then makes three more players: heavy (24
// ordinary items), mimicked (22 items, five flags and resident fields
// written to look like the world's JSON) and wanderer (the Star Chart, then
// the Portal Hall's rooms, with flags in the lookalike room). Every command
// a player sends is checked: a move must end in the room it names, and any
// other command must answer what it is expected to, or the run stops.
//
// For every seeded and new player it asks each question through
// readgas.Ask, one transaction each: the world's typed reads, the passport's
// questions and the Registry's read. Each player then signs the Registry
// for the Observatory and for every other room they solved (the ones they
// did not solve are refused), and goes through the stargazers' three gates.
// A session key's Sign is refused. A stranger walks into the Registry and
// types there, with the Registry's storage read before and after. Then
// SIGNERS more players each solve the library and sign for it, to show what
// a new page stores as the ledger grows. Last, it times each read as a free
// query. Dev chains only: it signs with test1 and the players' keys in
// <dir>. Run it again on the same chain and it skips what is done, except
// the measurements.

import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CallResult, type ChainEnv, LAUNCH_KEY, WORLD, addKey, call, makeEnv, mustCall, propose, qeval, repoRoot, rpcCall, sendCoins,
} from "../../web/e2e/support/chain.ts";

const NS = "gno.land/r/nym-warren001";
const PASSPORT = `${NS}/passport/v1`;
const REGISTRY = `${NS}/rooms/registry/v1`;
const READGAS = `${NS}/fixtures/readgas/v1`;
const STARGAZERS = `${NS}/fixtures/stargazers/v1`;
const OBSERVATORY = `${NS}/rooms/observatory/v1`;
const LIBRARY = `${NS}/rooms/library/v1`;
const PACKAGES: readonly [string, string][] = [
  [PASSPORT, "gno/r/nym-warren001/passport/v1"],
  [REGISTRY, "gno/r/nym-warren001/rooms/registry/v1"],
  [`${NS}/fixtures/lookalike/v1`, "gno/r/nym-warren001/fixtures/lookalike/v1"],
  [READGAS, "gno/r/nym-warren001/fixtures/readgas/v1"],
  [STARGAZERS, "gno/r/nym-warren001/fixtures/stargazers/v1"],
];
const QUESTIONS = [
  "none", "owner", "json",
  "w-name", "w-solves", "w-solved", "w-solved-slug", "w-solved-no", "w-holds", "w-holds-no",
  "joined", "name", "solves", "solved", "solved-no", "holds", "holds-no", "both", "rooms",
  "registry",
] as const;
const GAS = 400_000_000;
const SIGNERS = 24;

const [rpc, keysDir, outFile] = process.argv.slice(2);
if (!rpc || !keysDir) {
  console.error("usage: node tools/reads/measure.mts <rpc-url> <keys-dir> [out.json]");
  process.exit(2);
}
const env: ChainEnv = await makeEnv(Number(new URL(rpc).port), keysDir);
const remote = env.rpc.replace(/^https?:\/\//u, "");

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
/** The bytes a realm stores, from vm/qstorage ("storage: N, deposit: M"). */
async function storageOf(pkg: string): Promise<number> {
  const r = await abci("vm/qstorage", pkg);
  const n = /storage:\s*(\d+)/u.exec(r.data)?.[1];
  if (!r.ok || n === undefined) throw new Error(`vm/qstorage ${pkg}: ${r.data} ${r.log.slice(0, 300)}`);
  return Number(n);
}
const roomJSON = async (slug: string): Promise<{ listed: boolean; exits: { dir: string }[] } | null> =>
  JSON.parse(await qeval(env.rpc, `RoomJSON(${JSON.stringify(slug)})`)) as { listed: boolean; exits: { dir: string }[] } | null;

/** The value a call returned, from gnokey's output: ("yes" string). */
const answer = (r: CallResult): string => /\("((?:[^"\\]|\\.)*)" string\)/u.exec(r.out)?.[1] ?? "";
const stored = (out: string): number => Number(/STORAGE DELTA:\s+(-?\d+)/u.exec(out)?.[1] ?? "0");
const fee = (out: string): number => Number(/STORAGE FEE:\s+(-?\d+)ugnot/u.exec(out)?.[1] ?? "0");
const gasOf = (out: string): number => Number(/GAS USED:\s+(\d+)/u.exec(out)?.[1] ?? "0");
/** Why a call failed, from gnokey's output. */
const why = (out: string): string => /Data: (.*)/u.exec(out)?.[1] ?? out.slice(0, 200);

/** gnokey with stdin "\n" (the throwaway keys have empty passwords); its output, and whether it succeeded. */
function gnokey(args: readonly string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((ok) => {
    const child = execFile(env.gnokey, args, { timeout: 120_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
      const out = `${stdout}${stderr}`;
      ok({ ok: !err && !out.includes("--= Error =--"), out });
    });
    child.stdin?.end("\n");
  });
}
const tail = ["-chainid", env.chainId, "-remote", remote, "-insecure-password-stdin", "-home", env.keysHome];

/** gnokey maketx addpkg, keeping its output (chain.ts's addPackage drops it); only simulated with simulate. */
async function addpkg(pkg: string, dir: string, simulate: boolean): Promise<string> {
  const r = await gnokey([
    "maketx", "addpkg", "-pkgpath", pkg, "-pkgdir", dir, "-gas-fee", "1000000ugnot", "-gas-wanted", "500000000",
    "-max-deposit", "50000000ugnot", "-broadcast", ...(simulate ? ["-simulate", "only"] : []), ...tail, LAUNCH_KEY,
  ]);
  if (!r.ok) throw new Error(`addpkg ${pkg}: ${r.out.slice(0, 600)}`);
  return r.out;
}

/** A copy of dir without its test files, as tools/deploy.sh -T sends a package. */
async function stripped(dir: string): Promise<string> {
  const out = await mkdtemp(join(tmpdir(), "warren-reads-"));
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isFile() && !e.name.endsWith("_test.gno") && !e.name.endsWith("_filetest.gno")) await copyFile(join(dir, e.name), join(out, e.name));
  }
  return out;
}

// --- the packages, the rooms' ways in --------------------------------------
const deploys: { pkg: string; gas: number; gasWithTests: number; stored: number; fee: number }[] = [];
for (const [pkg, dir] of PACKAGES) {
  if (await exists(pkg)) continue;
  const full = join(repoRoot, dir);
  const gasWithTests = gasOf(await addpkg(pkg, full, true));
  const src = await stripped(full);
  const out = await addpkg(pkg, src, false);
  await rm(src, { recursive: true, force: true });
  deploys.push({ pkg, gas: gasOf(out), gasWithTests, stored: stored(out), fee: fee(out) });
}
if ((await roomJSON("lookalike"))?.listed !== true) await propose(env, "list", "lookalike", "Measuring: list the lookalike fixture.");
const hall = await roomJSON("portalhall");
for (const [dir, to] of [["mirror", "lookalike"], ["ledger", "registry"]] as const) {
  if (hall?.exits.some((e) => e.dir === dir) !== true) await mustCall(env, LAUNCH_KEY, "Dig", ["portalhall", dir, to, "out"], { maxDeposit: "3000000ugnot" });
}

// --- the players -------------------------------------------------------------
interface Player { name: string; key: string; address: string }
const players = JSON.parse(await readFile(join(keysDir, "players.json"), "utf8")) as Player[];

/** The slug of the room p is in, from the world's record of p. */
const roomOf = async (p: Player): Promise<string> =>
  (JSON.parse(await qeval(env.rpc, `PlayerJSON(${JSON.stringify(p.address)})`)) as { slug: string }).slug;
/** p types command; the run stops unless its output holds want. Returns the receipt. */
async function act(p: Player, command: string, want: string): Promise<CallResult> {
  const r = await mustCall(env, p.key, "Do", [command], { gas: 80_000_000, maxDeposit: "1000000ugnot" });
  if (!answer(r).includes(want)) throw new Error(`${p.name}> ${command}: expected ${JSON.stringify(want)}, got ${JSON.stringify(answer(r).slice(0, 300))}`);
  return r;
}
/** p moves with command; the run stops unless p is then in the room slug. Returns the receipt. */
async function go(p: Player, command: string, slug: string): Promise<CallResult> {
  const r = await mustCall(env, p.key, "Do", [command], { gas: 80_000_000, maxDeposit: "1000000ugnot" });
  const at = await roomOf(p);
  if (at !== slug) throw new Error(`${p.name}> ${command}: expected to be in ${slug}, but is in ${at}: ${answer(r).slice(0, 300)}`);
  return r;
}
/** A fresh funded key, joined under its name. */
async function newPlayer(name: string): Promise<Player> {
  const address = await addKey(env, name);
  await sendCoins(env, LAUNCH_KEY, address, 50_000_000);
  await mustCall(env, name, "Join", [name], { maxDeposit: "500000ugnot" });
  return { name, key: name, address };
}

const made: Record<string, (p: Player) => Promise<void>> = {
  heavy: async (p) => {
    await go(p, "s", "threshold");
    await go(p, "s", "portalhall");
    await go(p, "mirror", "lookalike");
    for (let i = 0; i < 24; i++) await act(p, "buy", "A mirror sells you a trinket.");
  },
  mimicked: async (p) => {
    await go(p, "s", "threshold");
    await go(p, "s", "portalhall");
    await go(p, "mirror", "lookalike");
    for (let i = 0; i < 22; i++) await act(p, `forge ${String(i)}`, "A mirror hands you something.");
    for (let i = 0; i < 5; i++) await act(p, `mark ${String(i)}`, "A mirror remembers you.");
    await act(p, "mimic", "The mirrors agree that you solved it.");
    await mustCall(env, p.key, "DeclareResident", ["", "llm", `","solves":9,"progress":[{"room":"`, `"}],"x":{"serial":1,"kind":"lens"`]);
  },
  wanderer: async (p) => {
    await go(p, "s", "threshold");
    await go(p, "e", "library");
    await act(p, "answer star", "You receive the silver feather.");
    await go(p, "w", "threshold");
    await go(p, "w", "tinker");
    await act(p, "lower lever", "grinding wheel");
    await act(p, "assemble lens", "You receive the brass lens.");
    await go(p, "e", "threshold");
    await go(p, "e", "library");
    const atlas = answer(await act(p, "read atlas", "bearing"));
    const bearing = /bearing (\d{4})/u.exec(atlas)?.[1];
    if (bearing === undefined) throw new Error(`wanderer> read atlas: no bearing in ${atlas.slice(0, 300)}`);
    await go(p, "u", "observatory");
    await act(p, `dial ${bearing} on telescope`, "You receive the star chart.");
    await go(p, "d", "library");
    await go(p, "w", "threshold");
    await go(p, "s", "portalhall");
    await go(p, "east", "lab");
    await go(p, "west", "portalhall");
    await go(p, "west", "hog");
    await go(p, "east", "portalhall");
    await go(p, "mirror", "lookalike");
    for (let i = 0; i < 5; i++) await act(p, `mark ${String(i)}`, "A mirror remembers you.");
    await go(p, "out", "portalhall");
    await go(p, "ledger", "registry");
    await go(p, "out", "portalhall");
  },
};
for (const [name, play] of Object.entries(made)) {
  if (players.some((p) => p.name === name)) continue;
  const p = await newPlayer(name);
  await play(p);
  players.push(p);
  await writeFile(join(keysDir, "players.json"), JSON.stringify(players, null, 2));
}

// --- the questions, one transaction each -------------------------------------
interface Row { player: string; bytes: number; gas: Record<string, number>; answers: Record<string, string>; stored: number }
const ask = async (p: Player): Promise<Row> => {
  const row: Row = { player: p.name, bytes: 0, gas: {}, answers: {}, stored: 0 };
  for (const q of QUESTIONS) {
    const r = await mustCall(env, LAUNCH_KEY, "Ask", [q, p.address], { pkg: READGAS, gas: GAS });
    row.gas[q] = r.gasUsed;
    row.answers[q] = answer(r);
    row.stored += Math.abs(stored(r.out)); // a read stores nothing
  }
  row.bytes = Number(row.answers["json"]);
  return row;
};
const rows: Row[] = [];
for (const p of players) rows.push(await ask(p));

// --- the Registry: sign, read, and the importer's gates --------------------------
interface Extra { player: string; what: string; ok: boolean; gas: number; stored: number; fee: number; out: string }
const extra: Extra[] = [];
const sessions: Extra[] = [];
const note = (player: string, what: string, r: { ok: boolean; out: string }, list = extra): void => {
  const value = /\("((?:[^"\\]|\\.)*)" string\)/u.exec(r.out)?.[1] ?? "";
  list.push({ player, what, ok: r.ok, gas: gasOf(r.out), stored: stored(r.out), fee: fee(r.out), out: r.ok ? value : why(r.out) });
};
const sign = (p: Player, room: string): Promise<CallResult> => call(env, p.key, "Sign", [room], { pkg: REGISTRY, gas: GAS, maxDeposit: "3000000ugnot" });
const short = (path: string): string => path.replace(`${NS}/`, "");
for (const p of players) {
  const solved = (rows.find((r) => r.player === p.name)?.answers["rooms"] ?? "").split(" ").filter(Boolean);
  for (const room of [OBSERVATORY, ...solved.filter((s) => s !== OBSERVATORY)]) note(p.name, `registry.Sign(${short(room)})`, await sign(p, room));
  note(p.name, "registry.Solved (readgas)", await mustCall(env, LAUNCH_KEY, "Ask", ["registry", p.address], { pkg: READGAS, gas: GAS }));
  for (const gate of ["Enter", "EnterWithChart", "EnterSigned"]) {
    note(p.name, `stargazers.${gate}`, await call(env, p.key, gate, [], { pkg: STARGAZERS, gas: GAS, maxDeposit: "1000000ugnot" }));
  }
}
const last = players.at(-1);
if (last) {
  note(last.name, `registry.Sign(${short(OBSERVATORY)}) again`, await sign(last, OBSERVATORY));
  note(last.name, "registry.Sign(observatory), a slug", await sign(last, "observatory"));
  note(last.name, "registry.Erase", await mustCall(env, last.key, "Erase", [], { pkg: REGISTRY, gas: GAS }));
  note(last.name, `registry.Sign(${short(OBSERVATORY)}) after Erase`, await sign(last, OBSERVATORY));
}

// A session key of the wanderer's, scoped to the Registry and the readgas
// rig: its readgas call goes through, and Sign refuses it.
const wanderer = players.find((p) => p.name === "wanderer");
if (wanderer) {
  const name = `${wanderer.name}-session-${String(Date.now())}`;
  await addKey(env, name);
  const list = await gnokey(["list", "-home", env.keysHome]);
  const pub = new RegExp(`${name} \\(local\\) - addr: g1[a-z0-9]+ pub: (gpub1[a-z0-9]+)`, "u").exec(list.out)?.[1];
  if (pub === undefined) throw new Error(`no public key for ${name} in: ${list.out.slice(0, 600)}`);
  const created = await gnokey([
    "maketx", "session", "create", "-pubkey", pub, "-allow-paths", `vm/exec:${REGISTRY}`, "-allow-paths", `vm/exec:${READGAS}`,
    "-expires-at", "1h", "-spend-limit", "10000000ugnot", "-gas-fee", "1000000ugnot", "-gas-wanted", "10000000", "-broadcast", ...tail, wanderer.key,
  ]);
  if (!created.ok) throw new Error(`session create: ${created.out.slice(0, 600)}`);
  const asSession = (pkg: string, func: string, args: string[]): Promise<{ ok: boolean; out: string }> => gnokey([
    "maketx", "call", "-pkgpath", pkg, "-func", func, ...args.flatMap((a) => ["-args", a]), "-gas-fee", "1000000ugnot", "-gas-wanted", "60000000",
    "-max-deposit", "3000000ugnot", "-master", wanderer.address, "-broadcast", ...tail, name,
  ]);
  note(wanderer.name, "session key: readgas.Ask(w-solved)", await asSession(READGAS, "Ask", ["w-solved", wanderer.address]), sessions);
  note(wanderer.name, `session key: registry.Sign(${short(LIBRARY)})`, await asSession(REGISTRY, "Sign", [LIBRARY]), sessions);
}

// --- a stranger walks into the Registry --------------------------------------
interface Visit { what: string; gas: number; stored: number; out: string; registry: number }
const visits: Visit[] = [];
const strangerFile = join(keysDir, "stranger.json");
const strangerDone = await readFile(strangerFile, "utf8").then(() => true, () => false);
if (!strangerDone) {
  const p = await newPlayer("stranger");
  await writeFile(strangerFile, JSON.stringify(p, null, 2));
  const step = async (what: string, r: CallResult): Promise<void> => {
    visits.push({ what, gas: r.gasUsed, stored: stored(r.out), out: answer(r).slice(0, 120), registry: await storageOf(REGISTRY) });
  };
  await go(p, "s", "threshold");
  await go(p, "s", "portalhall");
  visits.push({ what: "before", gas: 0, stored: 0, out: "", registry: await storageOf(REGISTRY) });
  await step("go ledger (first visit)", await go(p, "ledger", "registry"));
  await step("look", await act(p, "look", "Tall ledgers line the walls"));
  await step("examine ledger", await act(p, "examine ledger", ""));
  await step("sign ledger", await act(p, "sign ledger", "is not a command here"));
  await step("read ledger", await act(p, "read ledger", "is not a command here"));
  await step("out", await go(p, "out", "portalhall"));
  await step("go ledger (again)", await go(p, "ledger", "registry"));
  if (new Set(visits.map((v) => v.registry)).size !== 1) throw new Error(`a visitor changed the Registry's storage: ${JSON.stringify(visits)}`);
}

// --- the ledger grows: what a new page stores ----------------------------------
interface Page { signer: string; pagesBefore: number; gas: number; stored: number; fee: number }
const pages: Page[] = [];
const signersFile = join(keysDir, "signers.json");
const signers = await readFile(signersFile, "utf8").then((s) => JSON.parse(s) as Player[], () => [] as Player[]);
const pageCount = async (): Promise<number> => Number(/(\d+) pages signed/u.exec(await query(`${REGISTRY}.Render("")`))?.[1] ?? "-1");
for (let i = signers.length; i < SIGNERS; i++) {
  const p = await newPlayer(`signer${String(i).padStart(2, "0")}`);
  await go(p, "s", "threshold");
  await go(p, "e", "library");
  await act(p, "answer star", "You receive the silver feather.");
  const before = await pageCount();
  const r = await sign(p, LIBRARY);
  if (!r.ok) throw new Error(`${p.name} Sign: ${why(r.out)}`);
  pages.push({ signer: p.name, pagesBefore: before, gas: r.gasUsed, stored: stored(r.out), fee: fee(r.out) });
  signers.push(p);
  await writeFile(signersFile, JSON.stringify(signers, null, 2));
}

// --- free queries --------------------------------------------------------------
const timings: { player: string; expr: string; ms: number; out: string }[] = [];
for (const p of players) {
  for (const expr of [
    `${WORLD}.Solved("${p.address}","${OBSERVATORY}")`, `${WORLD}.Holds("${p.address}","${OBSERVATORY}","chart")`,
    `${PASSPORT}.Joined("${p.address}")`, `${PASSPORT}.Solved("${p.address}","${OBSERVATORY}")`, `${PASSPORT}.Holds("${p.address}","${OBSERVATORY}","chart")`,
  ]) {
    const t0 = performance.now();
    const out = await query(expr);
    timings.push({ player: p.name, expr, ms: Math.round(performance.now() - t0), out: out.trim() });
  }
}

// --- the report ----------------------------------------------------------------
const m = (g: number | undefined): string => (g === undefined ? "" : `${(g / 1e6).toFixed(2)}M`);
const cell = (s: string): string => s.replace(/\|/gu, "/");
let md = "| Package | Deploy gas | With tests (simulated) | Stored (B) | Deposit (ugnot) |\n|---|---:|---:|---:|---:|\n";
for (const d of deploys) md += `| ${d.pkg} | ${m(d.gas)} | ${m(d.gasWithTests)} | ${String(d.stored)} | ${String(d.fee)} |\n`;
md += `\n| Player | Record (B) | Stored by the questions (B) | ${QUESTIONS.join(" | ")} |\n|---|---:|---:|${QUESTIONS.map(() => "---:").join("|")}|\n`;
for (const r of rows) md += `| ${r.player} | ${String(r.bytes)} | ${String(r.stored)} | ${QUESTIONS.map((q) => `${m(r.gas[q])} (${cell(r.answers[q] ?? "")})`).join(" | ")} |\n`;
md += "\n| Player | Call | OK | Gas | Stored (B) | Deposit (ugnot) | Answer |\n|---|---|---|---:|---:|---:|---|\n";
for (const e of [...extra, ...sessions]) md += `| ${e.player} | ${e.what} | ${e.ok ? "yes" : "no"} | ${m(e.gas)} | ${String(e.stored)} | ${String(e.fee)} | ${cell(e.out)} |\n`;
md += "\n| Stranger | Gas | Stored (B, world) | Registry storage (B) | Answer |\n|---|---:|---:|---:|---|\n";
for (const v of visits) md += `| ${v.what} | ${m(v.gas)} | ${String(v.stored)} | ${String(v.registry)} | ${cell(v.out)} |\n`;
md += "\n| Signer | Pages before | Gas | Stored (B) | Deposit (ugnot) |\n|---|---:|---:|---:|---:|\n";
for (const g of pages) md += `| ${g.signer} | ${String(g.pagesBefore)} | ${m(g.gas)} | ${String(g.stored)} | ${String(g.fee)} |\n`;
md += "\n| Player | Query | ms | Answer |\n|---|---|---:|---|\n";
for (const t of timings) md += `| ${t.player} | ${t.expr.replace(/g1[a-z0-9]{38}/u, "…").replace(`${NS}/`, "")} | ${String(t.ms)} | ${t.out} |\n`;
console.log(md);
if (outFile) await writeFile(outFile, JSON.stringify({ rpc, deploys, rows, extra, sessions, visits, pages, timings }, null, 2));
