// The Warren sandbox (README.md here): one process that runs the node, the
// launch, the seeded rooms, the lister, the faucet and the public proxy, and
// wipes and relaunches the chain every night.
//
//   node tools/sandbox/sandbox.ts
//
// Settings come from the environment (config.ts). Stop it with SIGTERM or
// Ctrl+C: the node stops with it, and with it every bit of the chain's
// state, which lives only in memory.

import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Serial, TEST1, balance, rpcCall, waitForNode } from "./chain.ts";
import { type Config, loadConfig } from "./config.ts";
import { Faucet } from "./faucet.ts";
import { Lister } from "./lister.ts";
import { ADMIN_KEY, FAUCET_KEY, type Keys, type NodeHandle, ensureKeys, launch, pathsOf, rpcUrl, startNode, stopNode } from "./node.ts";
import { renderPage } from "./page.ts";
import { DEFAULT_LIMITS, type Phase, createProxy } from "./proxy.ts";
import { ALLOWED_METHODS } from "./rpcfilter.ts";
import { seedTemplates } from "./seed.ts";
import { loadRoomLint } from "./weblint.ts";

/** The next time of day `hhmm` (UTC) after `now`. */
export function nextReset(hhmm: string, now: Date): Date {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m));
  if (t.getTime() <= now.getTime()) t.setUTCDate(t.getUTCDate() + 1);
  return t;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(cfg: Config): Promise<void> {
  const logFile = join(pathsOf(cfg).logs, "sandbox.log");
  await mkdir(pathsOf(cfg).logs, { recursive: true });
  const log = (line: string): void => {
    const l = `${new Date().toISOString()} ${line}`;
    console.log(l);
    void appendFile(logFile, `${l}\n`).catch(() => undefined);
  };
  const rpc = rpcUrl(cfg);
  const keys: Keys = await ensureKeys(cfg);
  log(`sandbox: chain ${cfg.chainId}, node 127.0.0.1:${String(cfg.rpcPort)}, admin ${keys.admin}, faucet ${keys.faucet}`);

  const adminTxs = new Serial();
  const faucetTxs = new Serial();
  const lint = await loadRoomLint(cfg.repoRoot);
  const lister = new Lister({ rpc, gnokey: keys.gnokey, adminKey: ADMIN_KEY, serial: adminTxs, lint, listsPerOwner: cfg.listsPerOwner, log });
  const faucet = new Faucet({
    dripUgnot: cfg.dripUgnot,
    dripsPerAddress: cfg.dripsPerAddress,
    dripsPerClient: cfg.dripsPerClient,
    dripGapSec: cfg.dripGapSec,
    reserved: new Set([keys.admin, keys.faucet, TEST1]),
    balanceOf: (a) => balance(rpc, a),
    send: async (to, ugnot) => {
      const r = await faucetTxs.run(() => keys.gnokey.send(FAUCET_KEY, to, ugnot));
      return { ok: r.ok, hash: r.hash, detail: r.out };
    },
  });

  let phase: Phase = "starting";
  let detail = "";
  let lastReset: Date | null = null;
  let node: NodeHandle | null = null;
  let resetting = false;
  let stopping = false;
  // read through a function: the flag is set by the signal handler, between awaits
  const isStopping = (): boolean => stopping;
  let next = nextReset(cfg.resetAt, new Date());

  const height = async (): Promise<number | null> => {
    try {
      const s = await rpcCall<{ sync_info: { latest_block_height: string } }>(rpc, "status", {}, 2_000);
      return Number(s.sync_info.latest_block_height);
    } catch {
      return null;
    }
  };
  const floatLeft = async (): Promise<bigint | null> => {
    if (phase !== "up") return null;
    try {
      return await balance(rpc, keys.faucet);
    } catch {
      return null;
    }
  };

  const reset = async (why: string): Promise<void> => {
    if (resetting || stopping) return;
    resetting = true;
    log(`reset: ${why}`);
    phase = node === null ? "starting" : "resetting";
    faucet.open = false;
    await lister.stop();
    if (node !== null) await stopNode(node);
    node = null;
    faucet.clear();
    lister.clear();
    for (let attempt = 1; ; attempt++) {
      try {
        const started = Date.now();
        const h = await startNode(cfg, keys);
        node = h;
        void h.exited.then((code) => {
          if (node === h && !stopping && !resetting) {
            log(`node: gnodev exited (${String(code)}); resetting`);
            void reset("the node exited");
          }
        });
        await waitForNode(rpc, 180_000);
        log(`reset: node up in ${String(Math.round((Date.now() - started) / 1000))} s; launching`);
        const runs = await launch(cfg, log);
        log(`reset: launched in ${String(Math.round((Date.now() - started) / 1000))} s (${String(runs)} run${runs === 1 ? "" : "s"} of tools/launch.sh)`);
        if (cfg.seed === "templates") {
          const seeded = await seedTemplates(cfg, keys, adminTxs, lister, log);
          log(`reset: seeded ${String(seeded.length)} rooms in ${String(Math.round((Date.now() - started) / 1000))} s`);
        }
        break;
      } catch (e) {
        detail = String(e).slice(0, 300);
        log(`reset: attempt ${String(attempt)} failed: ${String(e).slice(0, 2000)}`);
        if (node !== null) await stopNode(node);
        node = null;
        if (attempt >= 3 || isStopping()) {
          phase = "failed";
          resetting = false;
          // try again in a quarter of an hour, not only at the next nightly reset
          if (!isStopping()) setTimeout(() => void reset("retry after a failed reset"), 15 * 60_000).unref();
          return;
        }
        await sleep(30_000 * attempt);
      }
    }
    phase = "up";
    detail = "";
    lastReset = new Date();
    faucet.open = true;
    lister.start();
    resetting = false;
  };

  const schedule = (): void => {
    next = nextReset(cfg.resetAt, new Date());
    setTimeout(() => {
      void reset("the nightly reset").finally(schedule);
    }, next.getTime() - Date.now()).unref();
  };

  const server = createProxy({
    upstreamPort: cfg.rpcPort,
    filter: { maxBatch: 10, maxTxGas: cfg.maxTxGas, maxMsgs: 10 },
    limits: DEFAULT_LIMITS,
    maxBodyBytes: cfg.maxBodyBytes,
    trustProxy: cfg.trustProxy,
    corsOrigin: cfg.corsOrigin,
    phase: () => phase,
    page: async (publicUrl, notice) => renderPage({
      chainId: cfg.chainId, publicUrl, phase, detail, height: phase === "up" ? await height() : null,
      resetAt: cfg.resetAt, nextReset: next, lastReset,
      dripUgnot: cfg.dripUgnot, dripsPerClient: cfg.dripsPerClient, dripGapSec: cfg.dripGapSec, floatLeft: await floatLeft(),
      rooms: lister.rooms, decisions: lister.decisions, methods: ALLOWED_METHODS, maxTxGas: cfg.maxTxGas, admin: keys.admin,
      ...(notice ? { notice } : {}),
    }),
    health: async () => ({
      chainId: cfg.chainId, phase, height: phase === "up" ? await height() : null,
      nextReset: next.toISOString(), lastReset: lastReset?.toISOString() ?? null,
      rooms: lister.rooms.length, listed: lister.rooms.filter((r) => r.listed).length,
      faucet: { dripUgnot: cfg.dripUgnot.toString(), sent: faucet.sent, leftUgnot: (await floatLeft())?.toString() ?? null },
    }),
    drip: (address, client) => faucet.drip(address, client),
    log,
  });
  server.listen(cfg.listenPort, cfg.listenHost, () => {
    log(`proxy: listening on ${cfg.listenHost}:${String(cfg.listenPort)}`);
  });

  const shutdown = async (sig: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log(`sandbox: ${sig}; stopping`);
    server.close();
    await lister.stop();
    if (node !== null) await stopNode(node);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await reset("start");
  schedule();
  if ((phase as Phase) !== "up") log(`sandbox: not up after start (${detail}); the proxy answers 503 until the next reset at ${next.toISOString()}`);
}

if (import.meta.main) {
  await main(loadConfig()).catch((e: unknown) => {
    console.error(`sandbox: ${String(e)}`);
    process.exit(1);
  });
}

