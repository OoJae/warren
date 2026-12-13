#!/usr/bin/env node
// warren-notifier: world events in, pings out.
//
//   node src/cli.ts --config notifier.yaml            follow the chain
//   node src/cli.ts --config notifier.yaml --once     catch up, then exit
//
// See README.md for the configuration.

import { parseArgs } from "node:util";
import { RoomBook, Rpc, follow, resolveNetwork, sourceFor } from "@warren/feed";
import { loadConfig } from "./config.ts";
import { Notifier } from "./notifier.ts";
import { Matcher } from "./notice.ts";
import { makeSink, redact } from "./sinks.ts";
import { State } from "./state.ts";

const USAGE = `usage: warren-notifier --config FILE [--once] [--from H]

  --config FILE   the subscriptions, sinks and network (JSON, or YAML by extension)
  --once          read up to the chain's latest height, deliver, and exit
  --from H        start at this height instead of the saved cursor or the config's start
`;

const { values: o } = parseArgs({
  options: {
    config: { type: "string", short: "c" },
    once: { type: "boolean", default: false },
    from: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});
if (o.help || o.config === undefined) {
  process.stdout.write(USAGE);
  process.exit(o.help ? 0 : 2);
}

const log = (s: string): void => {
  process.stderr.write(`notifier: ${s}\n`);
};

const cfg = await loadConfig(o.config);
const net = resolveNetwork({ network: cfg.network, rpc: cfg.rpc, indexer: cfg.indexer, gnoweb: cfg.gnoweb, chainId: cfg.chainId, world: cfg.world });
const source = sourceFor(net);
const state = await State.open(cfg.state, net.chainId, net.world);
const book = new RoomBook(net.world);
try {
  await book.load(new Rpc(net.rpc));
} catch (e) {
  log(`the world's room directory could not be read (${String(e).slice(0, 120)}); rooms will be learned from events`);
}

const sinks = Object.entries(cfg.sinks).map(([name, c]) => makeSink(name, c));
const notifier = new Notifier(state, sinks, new Matcher(cfg.subscriptions, book, state.visits, net.gnoweb), { world: net.world, log });

let from: number;
if (o.from !== undefined) {
  from = Number(o.from);
  if (!Number.isInteger(from) || from < 1) throw new Error("--from must be a height");
} else if (!state.fresh) from = state.cursor + 1;
else if (cfg.start === "latest") from = (await source.latestHeight()) + 1;
else from = cfg.start;
// A first run that starts at the head records where it started, so the next run resumes there.
if (state.fresh) state.cursor = from - 1;

log(
  `${net.world} on ${net.chainId} through ${source.label}, from height ${String(from)}; ` +
    `${String(cfg.subscriptions.length)} subscriptions; sinks: ${Object.entries(cfg.sinks)
      .map(([n, c]) => `${n} (${c.type === "stdout" ? "stdout" : redact(c.url)})`)
      .join(", ")}; state ${cfg.state}`,
);

const ac = new AbortController();
process.on("SIGINT", () => {
  ac.abort();
});
process.on("SIGTERM", () => {
  ac.abort();
});

const to = o.once ? await source.latestHeight() : undefined;
for await (const b of follow(source, {
  from,
  ...(to !== undefined ? { to } : {}),
  scope: () => ({ world: net.world }),
  intervalMs: cfg.pollSeconds * 1000,
  signal: ac.signal,
  onError: (e) => {
    log(`read failed, retrying: ${String(e).slice(0, 200)}`);
  },
})) {
  await notifier.handle(b);
}
if (!o.once) await notifier.retry();
await state.save();
log(`stopped at height ${String(state.cursor)}; delivered ${[...notifier.sent].map(([k, n]) => `${String(n)} to ${k}`).join(", ") || "nothing"}${state.pending.length ? `; ${String(state.pending.length)} waiting to retry` : ""}`);
