#!/usr/bin/env node
// warren-warden: report rooms that abuse their visitors. Read-only.
//
//   node src/cli.ts report --network onyx                 one report of everything so far
//   node src/cli.ts watch --network local --rpc http://127.0.0.1:26905
//
// See README.md for the options and what each finding means.

import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { RoomBook, Rpc, follow, plainText, resolveNetwork, sourceFor, type Network } from "@warren/feed";
import { Analyzer } from "./analyze.ts";
import { loadThresholds } from "./config.ts";
import { buildReport, renderMarkdown, type WardenReport } from "./report.ts";

const USAGE = `usage: warren-warden [report|watch] [options]

  --network local|onyx|mainnet   which chain (default local)
  --rpc URL                      JSON-RPC endpoint (reads, and blocks when there is no indexer)
  --indexer URL|none             tx-indexer GraphQL endpoint; "none" scans blocks over RPC
  --gnoweb URL                   gnoweb, for the Flag links
  --chain-id ID                  for the printed gnokey calls
  --world PATH                   the world realm (default gno.land/r/nym-warren001/world/v1)
  --from H                       first height to read (default 1)
  --to H                         last height (report; default the latest)
  --config FILE                  thresholds, JSON (see README.md)
  --md FILE                      write the Markdown report here (default: stdout)
  --json FILE                    write the JSON report here
  --interval SECONDS             watch: seconds between polls (default 10)
  --no-reads                     do not read the room directory from the world
`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    network: { type: "string" },
    rpc: { type: "string" },
    indexer: { type: "string" },
    gnoweb: { type: "string" },
    "chain-id": { type: "string" },
    world: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    config: { type: "string" },
    md: { type: "string" },
    json: { type: "string" },
    interval: { type: "string" },
    "no-reads": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const mode = positionals[0] ?? "report";
if (o.help || (mode !== "report" && mode !== "watch")) {
  process.stdout.write(USAGE);
  process.exit(o.help ? 0 : 2);
}

const int = (v: string | undefined, name: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a whole number`);
  return n;
};

const net: Network = resolveNetwork({
  network: o.network,
  rpc: o.rpc,
  indexer: o.indexer,
  gnoweb: o.gnoweb,
  chainId: o["chain-id"],
  world: o.world,
});
const thresholds = await loadThresholds(o.config);
const source = sourceFor(net);
const rpc = new Rpc(net.rpc);
const book = new RoomBook(net.world);
const analyzer = new Analyzer(net.world, book);
const notes: string[] = [];
const log = (s: string): void => {
  process.stderr.write(`warden: ${s}\n`);
};

// The world's own reads: the room directory and the policy realm. Free
// queries; a world that is not live answers none of them.
let policy = "";
if (!o["no-reads"]) {
  try {
    const w = JSON.parse(await rpc.qeval(net.world, "WorldJSON()")) as { policy?: string };
    policy = w.policy ?? "";
    await book.load(rpc);
  } catch (e) {
    const meta = await rpc.pkgMeta(net.world).catch(() => null);
    const status = typeof meta?.["status"] === "string" ? meta["status"] : "";
    notes.push(
      status !== "" && status !== "live"
        ? `the world package on this chain is "${plainText(status, 32)}"${typeof meta?.["reason"] === "string" ? ` (${plainText(meta["reason"], 120)})` : ""}: it answers no reads and runs no commands`
        : meta === null
          ? "the world package is not on this chain"
          : `the world answered no reads (${plainText(String(e), 120)}): rooms are known from events only`,
    );
  }
}

const from = int(o.from, "from") ?? 1;
const scope = (): { world: string; realms: string[] } => ({
  world: net.world,
  // refunds of rooms' storage outside the world's own calls; bounded for the indexer's filter
  realms: book.paths().filter((p) => p !== net.world).slice(0, 100),
});

async function emit(to: number): Promise<WardenReport> {
  if (!o["no-reads"]) await book.loadCode(rpc, book.paths()).catch(() => undefined);
  const rep = buildReport(analyzer.report(thresholds), {
    generatedAt: new Date().toISOString(),
    network: net,
    source: source.label,
    from,
    to,
    policy,
    notes,
  });
  const md = renderMarkdown(rep, (a) => analyzer.playerName(a) ?? "");
  if (o.json !== undefined) await writeFile(o.json, `${JSON.stringify(rep, null, 2)}\n`);
  if (o.md !== undefined) await writeFile(o.md, md);
  else if (mode === "report") process.stdout.write(md);
  return rep;
}

if (mode === "report") {
  const to = int(o.to, "to") ?? (await source.latestHeight());
  let n = 0;
  for await (const b of follow(source, { from, to, scope })) {
    for (const tx of b.txs) analyzer.ingest(tx);
    n += b.txs.length;
    if (!b.caughtUp) log(`read to height ${String(b.to)} (${String(n)} transactions)`);
  }
  const rep = await emit(to);
  const flagged = rep.rooms.filter((r) => r.flagged);
  log(`${source.label}: heights ${String(from)}..${String(to)}, ${String(n)} transactions, ${String(rep.rooms.length)} rooms, ${String(flagged.length)} flagged`);
} else {
  const ac = new AbortController();
  process.on("SIGINT", () => {
    ac.abort();
  });
  process.on("SIGTERM", () => {
    ac.abort();
  });
  const seen = new Set<string>();
  const interval = (int(o.interval, "interval") ?? 10) * 1000;
  log(`watching ${net.world} through ${source.label} from height ${String(from)}`);
  for await (const b of follow(source, { from, scope, intervalMs: interval, signal: ac.signal, onError: (e) => {
  log(`read failed, retrying: ${String(e)}`);
} })) {
    for (const tx of b.txs) analyzer.ingest(tx);
    if (!b.caughtUp && b.txs.length === 0) continue;
    const rep = await emit(b.to);
    for (const r of rep.rooms) {
      const key = `${r.path} ${r.verdicts.join(",")}`;
      if (r.flag === null || seen.has(key)) continue;
      seen.add(key);
      process.stdout.write(
        [
          `[h${String(b.to)}] FLAG ${r.slug} (${r.path}): ${r.verdicts.join(", ")}`,
          `  reason: ${r.flag.reason}`,
          `  run:    ${r.flag.gnokey}`,
          `  gnoweb: ${r.flag.gnoweb}`,
          "",
        ].join("\n"),
      );
    }
  }
  log("stopped");
}
