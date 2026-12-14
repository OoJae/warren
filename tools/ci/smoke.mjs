#!/usr/bin/env node
// Smoke check of the Warren on live networks: read-only ABCI queries over
// JSON-RPC. No keys, no transactions, no dependencies beyond Node 22+.
//
// usage: node tools/ci/smoke.mjs [NETWORK...] [--out DIR]
//
//   NETWORK  onyx, mainnet (the default is both), or name=URL for any other
//            node, e.g. local=http://127.0.0.1:26657 for a gnodev launched
//            with tools/launch.sh.
//   --out    also write DIR/receipt.md and DIR/receipt.json.
//
// For each package tools/launch.sh deploys, in its order:
//
//   - the status, from vm/qpkgmeta_json as tools/deploy.sh reads it: live;
//     inert (submitted, and parked until the network's package approver
//     enables it); or absent;
//   - when live, its reads:
//       every package   vm/qfile lists gnomod.toml and .gno files;
//       the world       vm/qeval WorldJSON() is the world's summary,
//                       MapSVG() draws the map (p/mapsvg), and vm/qrender
//                       draws the home page;
//       the stewards    vm/qrender draws the council's page;
//       each room       the world's RoomJSON("<slug>") names the room's
//                       realm, and SceneSVG("<slug>") draws it (p/scene);
//       the front page  vm/qrender draws r/home, from the world's reads;
//   - for the record only, whether each non-test .gno file on chain is the
//     same, byte for byte, as in this checkout.
//
// (vm/qeval is queried as vm/qeval_json, the same evaluation with its result
// as JSON rather than as Gno source text.)
//
// The receipt, a Markdown table per network, goes to stdout, to
// $GITHUB_STEP_SUMMARY when that is set, and to DIR with --out.
//
// Exit status 1 only when a package is live and one of its reads fails or
// answers something malformed. A package that is inert or absent is
// reported, not failed; so is a network that does not answer (with a
// warning), since that says nothing about the Warren.

import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));

const NETWORKS = {
  onyx: { rpc: "https://rpc.onyx.testnets.gno.land:443", chain: "onyx-1" },
  mainnet: { rpc: "https://rpc.gno.land:443", chain: "gnoland-1" },
};

const NS = "nym-warren001";
const WORLD = `gno.land/r/${NS}/world/v1`;
const STEWARDS = `gno.land/r/${NS}/stewards/v1`;
const HOME = `gno.land/r/${NS}/home`;
const ROOMS = ["commons", "library", "tinker", "observatory", "portalhall"];
// tools/launch.sh's PKGS, in its order: never spike/, attacks/ or fixtures/.
const PACKAGES = [
  ...["kit", "grammar", "scene", "templates", "mapsvg", "kittest"].map((p) => `p/${NS}/${p}/v1`),
  `r/${NS}/world/v1`,
  `r/${NS}/stewards/v1`,
  ...ROOMS.map((r) => `r/${NS}/rooms/${r}/v1`),
  `r/${NS}/home`,
];

const TIMEOUT_MS = 20_000;
const RETRY_WAITS_MS = [0, 2_000, 5_000];
const GH = process.env["GITHUB_ACTIONS"] === "true";

/** The node gave no usable answer (transport, HTTP or JSON-RPC failure). */
class NoAnswer extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (s, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

async function rpc(url, method, params) {
  let last = "";
  for (const wait of RETRY_WAITS_MS) {
    if (wait) await sleep(wait);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        last = `HTTP ${res.status}`;
        continue;
      }
      const body = await res.json();
      if (body.error !== undefined && body.error !== null) {
        last = `JSON-RPC error ${short(JSON.stringify(body.error))}`;
        continue;
      }
      return body.result;
    } catch (e) {
      // fetch's own message is just "fetch failed": the cause says why
      const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.code ?? e.cause.message})` : "";
      last = e instanceof Error ? `${e.name}: ${e.message}${cause}` : String(e);
    }
  }
  throw new NoAnswer(`${method}: ${last}`);
}

/** The line of an ABCI error log that says what went wrong. */
function why(log) {
  const lines = String(log ?? "").split("\n");
  const at = lines.findIndex((l) => l.startsWith("Msg Traces:"));
  const trace = at >= 0 ? lines[at + 1] ?? "" : "";
  const m = / - (.*)$/.exec(trace);
  return short((m?.[1] ?? lines.find((l) => l.trim() && !l.startsWith("--=")) ?? "error").trim());
}

/** An ABCI query: { ok, data } with data decoded, or { ok: false, error }. Throws NoAnswer. */
async function abci(net, path, data) {
  const r = await rpc(net.rpc, "abci_query", { path, data: Buffer.from(data).toString("base64") });
  const rb = r?.response?.ResponseBase;
  if (rb === undefined || rb === null) throw new NoAnswer(`abci_query ${path}: no ResponseBase in the answer`);
  if (rb.Error !== null && rb.Error !== undefined) return { ok: false, error: why(rb.Log) };
  return { ok: true, data: Buffer.from(rb.Data ?? "", "base64").toString("utf8") };
}

/** The string a function of a package returns, via vm/qeval_json. */
async function qevalString(net, pkg, expr) {
  const r = await abci(net, "vm/qeval_json", `${pkg}.${expr}`);
  if (!r.ok) return r;
  try {
    const v = JSON.parse(r.data)?.results?.[0]?.V;
    if (v?.["@type"] !== "/gno.StringValue" || typeof v.value !== "string") {
      return { ok: false, error: `${expr} did not return a string: ${short(r.data)}` };
    }
    return { ok: true, data: v.value };
  } catch {
    return { ok: false, error: `${expr}: the answer is not JSON: ${short(r.data)}` };
  }
}

/** The non-test files of a package in this checkout: name -> contents. */
function localSources(rel) {
  const dir = join(REPO, "gno", rel);
  const out = new Map();
  for (const f of readdirSync(dir)) {
    if (f.endsWith(".gno") && !f.endsWith("_test.gno") && !f.endsWith("_filetest.gno")) {
      out.set(f, readFileSync(join(dir, f), "utf8"));
    }
  }
  return out;
}

/**
 * One package on one network: its status, and when it is live, its reads.
 * A read that fails goes to row.failures (the run fails); a read the node
 * did not answer goes to row.warnings.
 */
async function checkPackage(net, rel, ctx) {
  const path = `gno.land/${rel}`;
  const row = { path, status: "unknown", reads: [], failures: [], warnings: [], notes: [], source: "" };
  const read = async (label, fn) => {
    try {
      const err = await fn();
      if (err) row.failures.push(`${label}: ${err}`);
      else row.reads.push(label);
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
      row.warnings.push(`${label}: no answer (${e.message})`);
    }
  };

  let meta;
  try {
    const r = await abci(net, "vm/qpkgmeta_json", path);
    if (!r.ok) {
      row.warnings.push(`vm/qpkgmeta_json: ${r.error}`);
      return row;
    }
    meta = JSON.parse(r.data);
  } catch (e) {
    if (!(e instanceof NoAnswer) && !(e instanceof SyntaxError)) throw e;
    row.warnings.push(`vm/qpkgmeta_json: ${e.message}`);
    return row;
  }
  if (!["live", "inert", "absent"].includes(meta.status)) {
    row.warnings.push(`vm/qpkgmeta_json: unknown status ${JSON.stringify(meta.status)}`);
    return row;
  }
  row.status = meta.status;
  if (meta.creator) row.creator = meta.creator;
  if (meta.status === "inert") {
    row.notes.push(`submitted at block ${meta.height ?? "?"}${meta.reason ? `; ${meta.reason}` : ""}`);
  }
  if (meta.status === "live" && meta.pending === true) row.notes.push("a redeploy is parked over it");
  if (meta.status !== "live") return row;

  // Every package: its file list, then (for the record) its code against this checkout.
  let listed = [];
  await read("files", async () => {
    const r = await abci(net, "vm/qfile", path);
    if (!r.ok) return r.error;
    listed = r.data.split("\n").filter(Boolean);
    if (!listed.includes("gnomod.toml") || !listed.some((f) => f.endsWith(".gno"))) {
      return `vm/qfile lists no gnomod.toml or no .gno file: ${short(listed.join(" "))}`;
    }
    return "";
  });
  if (listed.length > 0) {
    const local = localSources(rel);
    const differs = [];
    const missing = [];
    const unread = []; // listed, but not read: the read failed or got no answer
    for (const [name, want] of local) {
      if (!listed.includes(name)) {
        missing.push(name);
        continue;
      }
      let compared = false;
      await read(`file ${name}`, async () => {
        const r = await abci(net, "vm/qfile", `${path}/${name}`);
        if (!r.ok) return r.error;
        compared = true;
        if (r.data !== want) differs.push(name);
        return "";
      });
      if (!compared) unread.push(name);
    }
    const extra = listed.filter((f) => f.endsWith(".gno") && !f.endsWith("_test.gno") && !f.endsWith("_filetest.gno") && !local.has(f));
    const parts = [];
    if (differs.length) parts.push(`differs: ${differs.join(", ")}`);
    if (missing.length) parts.push(`not on chain: ${missing.join(", ")}`);
    if (extra.length) parts.push(`not in this checkout: ${extra.join(", ")}`);
    if (unread.length) parts.push(`not compared: ${unread.join(", ")}`);
    row.source = parts.length ? parts.join("; ") : `same (${local.size} ${local.size === 1 ? "file" : "files"})`;
    // one entry for the listing and the per-file reads together
    const nRead = row.reads.filter((r) => r.startsWith("file ")).length;
    row.reads = row.reads.filter((r) => r !== "files" && !r.startsWith("file "));
    row.reads.unshift(`files (${listed.length} listed, ${nRead} read)`);
  }

  if (path === WORLD) {
    ctx.worldLive = true;
    await read("WorldJSON", async () => {
      const r = await qevalString(net, WORLD, "WorldJSON()");
      if (!r.ok) return r.error;
      let w;
      try {
        w = JSON.parse(r.data);
      } catch {
        return `not JSON: ${short(r.data)}`;
      }
      if (w?.path !== WORLD) return `path is ${JSON.stringify(w?.path)}, not ${WORLD}`;
      for (const k of ["rooms", "players", "items", "height"]) {
        if (typeof w[k] !== "number") return `${k} is not a number: ${short(r.data)}`;
      }
      ctx.world = Object.fromEntries(
        ["version", "spawn", "policy", "successor", "rooms", "players", "items", "height"].map((k) => [k, w[k]]),
      );
      return "";
    });
    await read("MapSVG", async () => {
      const r = await qevalString(net, WORLD, "MapSVG()");
      if (!r.ok) return r.error;
      return r.data.startsWith("<svg") ? "" : `not an SVG: ${short(r.data, 80)}`;
    });
    await read("Render", async () => {
      const r = await abci(net, "vm/qrender", `${WORLD}:`);
      if (!r.ok) return r.error;
      return r.data.trim() ? "" : "the home page is empty";
    });
  }

  if (path === STEWARDS) {
    await read("Render", async () => {
      const r = await abci(net, "vm/qrender", `${STEWARDS}:`);
      if (!r.ok) return r.error;
      return r.data.startsWith("# Warren stewards") ? "" : `unexpected page: ${short(r.data, 80)}`;
    });
  }

  if (path === HOME) {
    await read("Render", async () => {
      const r = await abci(net, "vm/qrender", `${HOME}:`);
      if (!r.ok) return r.error;
      return r.data.startsWith("# Warren") ? "" : `unexpected page: ${short(r.data, 80)}`;
    });
  }

  const slug = ROOMS.find((s) => path === `gno.land/r/${NS}/rooms/${s}/v1`);
  if (slug !== undefined) {
    if (!ctx.worldLive) {
      row.notes.push("the world is not live, so the room's reads (through the world) were skipped");
    } else {
      await read("RoomJSON", async () => {
        const r = await qevalString(net, WORLD, `RoomJSON(${JSON.stringify(slug)})`);
        if (!r.ok) return r.error;
        let room;
        try {
          room = JSON.parse(r.data);
        } catch {
          return `not JSON: ${short(r.data)}`;
        }
        if (room === null) return `the world has no room ${slug}: did the realm's init register it?`;
        if (room.path !== path) return `slug ${slug} names ${room.path}, not ${path}`;
        row.notes.push(room.listed ? "listed" : "unlisted");
        return "";
      });
      await read("SceneSVG", async () => {
        const r = await qevalString(net, WORLD, `SceneSVG(${JSON.stringify(slug)})`);
        if (!r.ok) return r.error;
        return r.data.startsWith("<svg") ? "" : `not an SVG: ${short(r.data, 80)}`;
      });
    }
  }
  return row;
}

async function checkNetwork(name, net) {
  // warnings: about the network itself; each row keeps its own
  const result = { name, rpc: net.rpc, chain: "", height: "", reachable: false, rows: [], worldLive: false, world: null, warnings: [] };
  try {
    const st = await rpc(net.rpc, "status", {});
    result.chain = st?.node_info?.network ?? "";
    result.height = st?.sync_info?.latest_block_height ?? "";
    result.reachable = true;
  } catch (e) {
    if (!(e instanceof NoAnswer)) throw e;
    result.warnings.push(`${net.rpc} did not answer: ${e.message}`);
    return result;
  }
  if (net.chain && result.chain !== net.chain) {
    result.warnings.push(`${net.rpc} is chain ${result.chain}, not ${net.chain}`);
  }
  const ctx = { worldLive: false, world: null };
  for (const rel of PACKAGES) result.rows.push(await checkPackage(net, rel, ctx));
  result.worldLive = ctx.worldLive;
  result.world = ctx.world;
  return result;
}

const cell = (s) => String(s).replaceAll("|", "\\|").replaceAll("\n", " ");
// A workflow command's message: %, CR and LF escaped, as GitHub requires.
const ghEscape = (s) => String(s).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

function markdown(results, meta) {
  const out = [];
  const failed = results.flatMap((n) => n.rows.filter((r) => r.failures.length).map((r) => `${n.name} ${r.path}`));
  out.push(`# Warren smoke receipt`, "");
  out.push(`${meta.when} · commit \`${meta.commit}\` · read-only queries, no transactions`, "");
  out.push(failed.length ? `**FAILED:** a live package's reads broke: ${failed.join(", ")}.` : "**OK:** no live package has a broken read.", "");
  for (const n of results) {
    out.push(`## ${n.name}`, "");
    if (!n.reachable) {
      out.push(`${n.rpc} did not answer, so nothing was checked.`, "");
      for (const w of n.warnings) out.push(`- warning: ${cell(w)}`);
      out.push("");
      continue;
    }
    out.push(`${n.rpc} · chain \`${n.chain}\` · block ${n.height}`, "");
    for (const w of n.warnings) out.push(`- warning: ${cell(w)}`);
    if (n.warnings.length) out.push("");
    const count = (s) => n.rows.filter((r) => r.status === s).length;
    out.push(`${n.rows.length} packages: ${count("live")} live, ${count("inert")} inert, ${count("absent")} absent${count("unknown") ? `, ${count("unknown")} unknown` : ""}.`, "");
    out.push("| Package | Status | Reads | Code vs this commit | Notes |", "|---|---|---|---|---|");
    for (const r of n.rows) {
      const reads = r.status !== "live" ? "–" : r.failures.length ? `**FAILED** ${r.failures.join("; ")}` : r.reads.join(", ") || "–";
      const notes = [...r.notes, ...r.warnings.map((w) => `warning: ${w}`)].join("; ");
      out.push(`| \`${r.path.replace(/^gno\.land\//, "")}\` | ${r.status} | ${cell(reads)} | ${cell(r.source || "–")} | ${cell(notes || "")} |`);
    }
    out.push("");
    out.push(
      n.world
        ? `**World:** \`${JSON.stringify(n.world)}\``
        : n.worldLive
          ? "**World:** live, but WorldJSON() gave no summary (see its row)."
          : "**World:** not live, so there is no WorldJSON() to summarize.",
      "",
    );
  }
  return out.join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  let outDir = "";
  const picked = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--out") outDir = args[++i] ?? "";
    else if (a === "-h" || a === "--help") {
      console.log("usage: node tools/ci/smoke.mjs [onyx|mainnet|name=URL ...] [--out DIR]");
      return 0;
    } else if (NETWORKS[a]) picked.push([a, NETWORKS[a]]);
    else if (/^[a-z][\w-]*=https?:\/\/\S+$/.test(a)) {
      const [name, url] = [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)];
      picked.push([name, { rpc: url, chain: "" }]);
    } else {
      console.error(`unknown argument ${a}; usage: node tools/ci/smoke.mjs [onyx|mainnet|name=URL ...] [--out DIR]`);
      return 2;
    }
  }
  if (args.includes("--out") && !outDir) {
    console.error("--out needs a directory");
    return 2;
  }
  if (picked.length === 0) picked.push(...Object.entries(NETWORKS));

  const results = [];
  for (const [name, net] of picked) results.push(await checkNetwork(name, net));

  const meta = {
    when: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    commit: (process.env["GITHUB_SHA"] ?? "").slice(0, 12) || "local",
  };
  const md = markdown(results, meta);
  console.log(md);
  if (process.env["GITHUB_STEP_SUMMARY"]) appendFileSync(process.env["GITHUB_STEP_SUMMARY"], `${md}\n`);
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "receipt.md"), `${md}\n`);
    writeFileSync(join(outDir, "receipt.json"), `${JSON.stringify({ ...meta, networks: results }, null, 2)}\n`);
  }

  let failed = 0;
  for (const n of results) {
    const warnings = [...n.warnings, ...n.rows.flatMap((r) => r.warnings.map((w) => `${r.path}: ${w}`))];
    for (const w of warnings) {
      if (GH) console.log(`::warning title=smoke ${n.name}::${ghEscape(w)}`);
      else console.error(`warning: ${n.name}: ${w}`);
    }
    for (const r of n.rows) {
      for (const f of r.failures) {
        failed++;
        if (GH) console.log(`::error title=smoke ${n.name}::${ghEscape(`${r.path}: ${f}`)}`);
        else console.error(`FAILED: ${n.name}: ${r.path}: ${f}`);
      }
    }
  }
  return failed ? 1 : 0;
}

process.exitCode = await main();
