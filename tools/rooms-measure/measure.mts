// Gas and storage of the Rogues' Gallery, the Lamp Door and the Lantern Hall
// on a local chain with the Warren launched (web/e2e/support/dev-node.ts):
// deploy, list and dig the three rooms as test1, then play them with fresh
// keys, and print what each command cost. A refused command is simulated
// (as the web client does) and then broadcast anyway (as gnoweb's forms or
// gnokey would), and the script checks that it cost its fee and nothing else.
//
//   node tools/rooms-measure/measure.mts <keys dir> [rpc port] > out.txt
//
// Local dev chains only: it signs with gnodev's public test1 key.

import { execFile } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LAUNCH_KEY, STEWARDS, WORLD, addKey, makeEnv, qeval, repoRoot, rpcCall, sendCoins } from "../../web/e2e/support/chain.ts";

const keys = process.argv[2] ?? "";
if (keys === "") throw new Error("usage: measure.mts <keys dir> [rpc port]");
const port = Number(process.argv[3] ?? "34257");
const env = await makeEnv(port, keys);
const remote = env.rpc.replace(/^https?:\/\//, "");
const FEE = 1_000_000; // ugnot, the -gas-fee of every command here
const GAS = 60_000_000; // gas wanted: room to measure, not a budget

interface Tx { ok: boolean; gas: number; bytes: number; storageFee: number; hash: string; height: number; error: string; out: string }

function gnokey(args: readonly string[]): Promise<string> {
  return new Promise((ok) => {
    const c = execFile(env.gnokey, args, { timeout: 180_000, maxBuffer: 16 << 20 }, (_e, o, e) => ok(`${o}${e}`));
    c.stdin?.end("\n");
  });
}

function parse(out: string): Tx {
  const num = (re: RegExp): number => Number(re.exec(out)?.[1] ?? "0");
  const ok = /^OK!/m.test(out) && !out.includes("--= Error =--");
  const error = ok ? "" : (/Data: (.*)/.exec(out)?.[1] ?? out.split("\n").filter((l) => l && !l.startsWith("Enter password")).slice(0, 3).join(" | "));
  return {
    ok, error, out,
    gas: num(/GAS USED:\s+(\d+)/), bytes: num(/STORAGE DELTA:\s+(-?\d+) bytes/), storageFee: num(/STORAGE FEE:\s+(\d+)ugnot/),
    hash: /TX HASH:\s+(\S+)/.exec(out)?.[1] ?? "", height: num(/HEIGHT:\s+(\d+)/),
  };
}

/** A call; simulate "test" (the default: simulate, broadcast if it passes), "only" or "skip" (broadcast even if it would fail). */
async function call(key: string, func: string, args: readonly string[], o: { pkg?: string; simulate?: "test" | "only" | "skip"; deposit?: number } = {}): Promise<Tx> {
  return parse(await gnokey([
    "maketx", "call", "-pkgpath", o.pkg ?? WORLD, "-func", func, ...args.flatMap((a) => ["-args", a]),
    "-gas-fee", `${String(FEE)}ugnot`, "-gas-wanted", String(GAS), "-max-deposit", `${String(o.deposit ?? 500_000)}ugnot`,
    "-broadcast", "-simulate", o.simulate ?? "test", "-chainid", env.chainId, "-remote", remote, "-insecure-password-stdin", "-home", keys, key,
  ]));
}

async function addpkg(dir: string, path: string): Promise<Tx> {
  // Only what a deploy sends: gnomod.toml and the non-test .gno files.
  const tmp = mkdtempSync(join(tmpdir(), "rooms-measure-"));
  for (const f of readdirSync(dir)) if (f === "gnomod.toml" || (f.endsWith(".gno") && !f.endsWith("_test.gno"))) copyFileSync(join(dir, f), join(tmp, f));
  return parse(await gnokey([
    "maketx", "addpkg", "-pkgpath", path, "-pkgdir", tmp, "-gas-fee", `${String(FEE)}ugnot`, "-gas-wanted", "500000000", "-max-deposit", "50000000ugnot",
    "-broadcast", "-chainid", env.chainId, "-remote", remote, "-insecure-password-stdin", "-home", keys, LAUNCH_KEY,
  ]));
}

async function balance(addr: string): Promise<number> {
  const r = await rpcCall<{ response: { ResponseBase: { Data: string | null } } }>(env.rpc, "abci_query", { path: `bank/balances/${addr}`, data: "" });
  const s = Buffer.from(r.response.ResponseBase.Data ?? "", "base64").toString();
  return Number(/(\d+)ugnot/.exec(s)?.[1] ?? "0");
}

const rows: string[] = [];
let maxGas = { gas: 0, what: "" };
let maxFee = { fee: 0, what: "" };
function row(who: string, what: string, t: Tx, note = ""): Tx {
  const line = `${who.padEnd(6)} ${what.padEnd(34)} ${(t.ok ? "ok" : "FAILED").padEnd(7)} gas ${String(t.gas).padStart(10)}  storage ${String(t.bytes).padStart(6)} B  ${String(t.storageFee).padStart(7)} ugnot${note ? `  ${note}` : ""}`;
  rows.push(line);
  console.log(line);
  if (!t.ok && note === "") console.log(`       ${t.error.slice(0, 300)}`);
  if (who !== "test1" && t.gas > maxGas.gas) maxGas = { gas: t.gas, what: `${who} ${what}` };
  if (who !== "test1" && t.storageFee > maxFee.fee) maxFee = { fee: t.storageFee, what: `${who} ${what}` };
  return t;
}

async function must(who: string, what: string, p: Promise<Tx>): Promise<Tx> {
  const t = row(who, what, await p);
  if (!t.ok) throw new Error(`${who} ${what}: ${t.out.slice(0, 1500)}`);
  return t;
}

const room = async (slug: string): Promise<string> => qeval(env.rpc, `RoomJSON(${JSON.stringify(slug)})`);
const player = async (addr: string): Promise<string> => qeval(env.rpc, `PlayerJSON(${JSON.stringify(addr)})`);
const say = async (who: string, cmd: string): Promise<Tx> => must(who, cmd, call(who, "Do", [cmd]));

// --- deploy, list, dig ----------------------------------------------------------
console.log("== deploy (test1), list (stewards), dig (test1)");
const rooms = [
  { slug: "checks", dir: "checks", reason: "List the Rogues' Gallery: a demonstration of the world's checks. Every exhibit but forge is a reply the world refuses before applying any of it; the realm stores nothing." },
  { slug: "lampdoor", dir: "lampdoor", reason: "List the Lamp Door: a side room. A player marked [AI] (a self-declaration) lights the lamp; others pass while it burns. Its realm stores nothing." },
  { slug: "lanternhall", dir: "lanternhall", reason: "List the Lantern Hall: seven players light seven lanterns within a day's watch and the gate opens for them. Its realm stores nothing." },
];
for (const r of rooms) {
  if ((await room(r.slug)) === "null") await must("test1", `addpkg ${r.slug}`, addpkg(join(repoRoot, "gno/r/nym-warren001", r.dir, "v1"), `gno.land/r/nym-warren001/${r.dir}/v1`));
  if (!(await room(r.slug)).includes('"listed":true')) await must("test1", `Propose list ${r.slug}`, call(LAUNCH_KEY, "Propose", ["list", r.slug, r.reason], { pkg: STEWARDS, deposit: 3_000_000 }));
}
const dig = async (from: string, dir: string, to: string, back: string): Promise<void> => {
  if ((await room(from)).includes(`"dir":"${dir}"`)) return;
  await must("test1", `Dig ${from} ${dir} ${to} ${back || "(one way)"}`, call(LAUNCH_KEY, "Dig", [from, dir, to, back], { deposit: 3_000_000 }));
};
await dig("portalhall", "gallery", "checks", "out");
await dig("portalhall", "lampdoor", "lampdoor", "out");
await dig("portalhall", "lanterns", "lanternhall", "out");
await dig("lampdoor", "north", "lanternhall", "");
await dig("lanternhall", "north", "observatory", "");

// --- players --------------------------------------------------------------------------
console.log("== players: fresh keys, funded by test1, joined, walked to the portal hall");
const names = ["vis", "wick", "lit1", "lit2", "lit3", "lit4", "lit5", "lit6", "lit7", "late"];
const addr: Record<string, string> = {};
for (const n of names) {
  addr[n] = await addKey(env, n);
  await sendCoins(env, LAUNCH_KEY, addr[n] ?? "", 20_000_000);
  await must(n, `Join ${n}`, call(n, "Join", [n]));
  await say(n, "s");
  await say(n, "s");
}

// --- the Rogues' Gallery ----------------------------------------------------------------
console.log("== the Rogues' Gallery");
await say("vis", "gallery");
await say("vis", "read plaque");
await say("vis", "take ticket");
const refusals: { cmd: string; simulated: string; broadcast: string; fee: boolean; unchanged: boolean; hash: string; log: string }[] = [];
for (const cmd of ["teleport", "steal", "hoard", "paint door purple", "flood", "heist", "reenter"]) {
  const a = addr["vis"] ?? "";
  const before = { bal: await balance(a), p: await player(a), r: await room("checks") };
  const sim = await call("vis", "Do", [cmd], { simulate: "only" });
  const sent = await call("vis", "Do", [cmd], { simulate: "skip" });
  const after = { bal: await balance(a), p: await player(a), r: await room("checks") };
  const fee = before.bal - after.bal === FEE;
  const unchanged = before.p === after.p && before.r === after.r;
  row("vis", `${cmd} (simulated)`, sim, sim.ok ? "NOT REFUSED" : `refused: ${sim.error.slice(0, 110)}`);
  row("vis", `${cmd} (broadcast)`, sent, `${sent.ok ? "NOT REFUSED" : "refused"}; balance -${String(before.bal - after.bal)} ugnot (fee ${fee ? "only" : "AND MORE"}); player and room ${unchanged ? "unchanged" : "CHANGED"}; height ${String(sent.height)}`);
  refusals.push({ cmd, simulated: sim.error, broadcast: sent.error, fee, unchanged, hash: sent.hash, log: sent.out });
}
await say("vis", "steal ticket");
await say("vis", "paint door open");
await say("vis", "forge");
await say("vis", "out");

// --- the Lamp Door --------------------------------------------------------------------------
console.log("== the Lamp Door");
await say("wick", "lampdoor");
await must("wick", "DeclareResident", call("wick", "DeclareResident", ["", "llm", "scripted", "rooms-measure"]));
await say("lit1", "lampdoor");
await say("lit1", "light lamp");
await say("lit1", "n");
await say("wick", "n");
await say("wick", "light lamp");
await say("wick", "light lamp");
await say("lit1", "n"); // the first passage: an ember, a flag, a solve
await say("late", "lampdoor");
await say("late", "n"); // late's first passage, into the hall
await say("late", "out");
await say("late", "lampdoor");
await say("late", "n"); // a second passage: nothing more is given

// --- the Lantern Hall ----------------------------------------------------------------------------
console.log("== the Lantern Hall");
for (const n of ["lit2", "lit3", "lit4", "lit5", "lit6", "lit7"]) await say(n, "lanterns");
await say("lit1", "light");
await say("lit1", "light");
await say("lit1", "n");
await say("lit1", "count");
for (const n of ["lit2", "lit3", "lit4", "lit5", "lit6", "lit7"]) await say(n, "light");
await say("late", "n"); // the gate is open, but late lit none
await say("late", "light"); // a late hand still counts
await say("late", "n");
await say("lit1", "n");
await say("lit2", "n");
await say("lit3", "look");

const out = { rows, refusals: refusals.map(({ log, ...r }) => r), sampleRefusedLog: refusals.find((r) => r.cmd === "hoard")?.log ?? "", reenterLog: refusals.find((r) => r.cmd === "reenter")?.log ?? "", maxGas, maxFee };
writeFileSync(join(keys, "measure.json"), JSON.stringify(out, null, 2));
console.log(`== max visitor gas: ${String(maxGas.gas)} (${maxGas.what}); max visitor storage fee: ${String(maxFee.fee)} ugnot (${maxFee.what})`);
console.log(`== results in ${join(keys, "measure.json")}`);
