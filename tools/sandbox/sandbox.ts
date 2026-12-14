// The Warren sandbox (README.md here): one process that runs the node, the
// launch, the seeded rooms, the lister, the faucet and the public proxy, and
// wipes and relaunches the chain every night.
//
//   node tools/sandbox/sandbox.ts
//
// Settings come from the environment (config.ts). Stop it with SIGTERM or
// Ctrl+C: the node stops with it, and with it every bit of the chain's
// state, which lives only in memory. SIGHUP wipes and relaunches the chain
// at once, as the nightly reset does.
//
// Every run of the chain has its own chain id (chainid.ts). /health and the
// page name the id of the run being served; during a reset, or after one
// failed, they still name the last run that was up, and they change to the
// new run's id at the same moment the phase changes to "up". Only before
// the first run is up do they name the run being started.

import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Serial, TEST1, balance, rpcCall, waitForNode } from "./chain.ts";
import { ChainIds } from "./chainid.ts";
import { type Config, loadConfig } from "./config.ts";
import { Faucet } from "./faucet.ts";
import { Lister } from "./lister.ts";
import { ADMIN_KEY, FAUCET_KEY, type Keys, type NodeHandle, freshKeys, launch, pathsOf, rpcUrl, startNode, stopNode } from "./node.ts";
import { renderPage } from "./page.ts";
import { DEFAULT_LIMITS, type Phase, createProxy } from "./proxy.ts";
import { ALLOWED_METHODS, DEFAULT_FILTER } from "./rpcfilter.ts";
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

/**
 * What belongs to one run of the chain, from one reset to the next. All of
 * it is made new at every reset (and at every retry of one): the chain id
 * and the keys, so that no transaction signed on an earlier run can be
 * broadcast again on this one (chainid.ts and freshKeys say why), and with
 * them the lister's and the faucet's records, which describe only this run.
 */
interface Run {
  readonly chainId: string;
  readonly keys: Keys;
  readonly adminTxs: Serial;
  readonly lister: Lister;
  readonly faucet: Faucet;
}

const RESETTING = { ok: false, status: 503, message: "The sandbox is being reset; try again in a few minutes.", retryAfterSec: 300 } as const;

async function main(cfg: Config): Promise<void> {
  const logFile = join(pathsOf(cfg).logs, "sandbox.log");
  await mkdir(pathsOf(cfg).logs, { recursive: true });
  const log = (line: string): void => {
    const l = `${new Date().toISOString()} ${line}`;
    console.log(l);
    void appendFile(logFile, `${l}\n`).catch(() => undefined);
  };
  const rpc = rpcUrl(cfg);
  const lint = await loadRoomLint(cfg.repoRoot);
  // the chain ids given out, in the state directory, which survives resets
  const ids = await ChainIds.load(cfg.chainIdBase, join(cfg.stateDir, "chain-ids"));
  log(`sandbox: chain ids ${cfg.chainIdBase}-<yymmdd-hhmm of each run's start, UTC>, node 127.0.0.1:${String(cfg.rpcPort)}`);

  const newRun = async (chainId: string): Promise<Run> => {
    const keys = await freshKeys(cfg, `run-${String(Date.now())}`, chainId);
    const adminTxs = new Serial();
    const faucetTxs = new Serial();
    const lister = new Lister({ rpc, gnokey: keys.gnokey, adminKey: ADMIN_KEY, serial: adminTxs, lint, listsPerOwner: cfg.listsPerOwner, log });
    const faucet = new Faucet({
      dripUgnot: cfg.dripUgnot,
      dripsPerAddress: cfg.dripsPerAddress,
      dripsPerClient: cfg.dripsPerClient,
      dripGapSec: cfg.dripGapSec,
      dripsPerHour: cfg.dripsPerHour,
      reserved: new Set([keys.admin, keys.faucet, TEST1]),
      balanceOf: (a) => balance(rpc, a),
      send: async (to, ugnot) => {
        const r = await faucetTxs.run(() => keys.gnokey.send(FAUCET_KEY, to, ugnot));
        return { ok: r.ok, hash: r.hash, detail: r.out };
      },
    });
    faucet.open = false;
    log(`reset: chain id ${chainId}; new keys for this run: admin ${keys.admin}, faucet ${keys.faucet}`);
    return { chainId, keys, adminTxs, lister, faucet };
  };
  // the run being served; null while the chain is being reset
  let cur: Run | null = null;
  const current = (): Run | null => cur;
  // the chain id /health and the page name: the run being served, else the
  // last one that was up, else (before any was up) the run being started
  let shownChainId = "";
  let everUp = false;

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
    const r = current();
    if (phase !== "up" || r === null) return null;
    try {
      return await balance(rpc, r.keys.faucet);
    } catch {
      return null;
    }
  };

  // the retry after a failed reset, cleared by any reset that starts before it
  let retry: NodeJS.Timeout | null = null;
  const reset = async (why: string): Promise<void> => {
    if (resetting || stopping) return;
    resetting = true;
    if (retry !== null) clearTimeout(retry);
    retry = null;
    log(`reset: ${why}`);
    phase = node === null ? "starting" : "resetting";
    const old = current();
    cur = null;
    if (old !== null) {
      old.faucet.open = false;
      await old.lister.stop();
    }
    if (node !== null) await stopNode(node);
    node = null;
    let run: Run;
    for (let attempt = 1; ; attempt++) {
      try {
        const started = Date.now();
        const chainId = ids.next(new Date(started));
        if (!everUp) shownChainId = chainId;
        run = await newRun(chainId);
        const h = await startNode(cfg, run.keys, run.chainId);
        node = h;
        void h.exited.then((code) => {
          if (node === h && !stopping && !resetting) {
            log(`node: gnodev exited (${String(code)}); resetting`);
            void reset("the node exited");
          }
        });
        await waitForNode(rpc, 180_000);
        log(`reset: node up in ${String(Math.round((Date.now() - started) / 1000))} s; launching`);
        const runs = await launch(cfg, run.keys, log);
        log(`reset: launched in ${String(Math.round((Date.now() - started) / 1000))} s (${String(runs)} run${runs === 1 ? "" : "s"} of tools/launch.sh)`);
        if (cfg.seed === "templates") {
          const seeded = await seedTemplates(cfg, run.keys, run.adminTxs, run.lister, log);
          log(`reset: seeded ${String(seeded.length)} rooms in ${String(Math.round((Date.now() - started) / 1000))} s`);
        }
        break;
      } catch (e) {
        // the page shows only this; the error, with the state directory's paths and the launch's output, goes to the log
        detail = `the reset failed ${String(attempt)} time${attempt === 1 ? "" : "s"}; it is tried again in ${attempt >= 3 ? "15 minutes" : "a minute or two"}.`;
        log(`reset: attempt ${String(attempt)} failed: ${String(e).slice(0, 2000)}`);
        if (node !== null) await stopNode(node);
        node = null;
        if (attempt >= 3 || isStopping()) {
          phase = "failed";
          resetting = false;
          // try again in a quarter of an hour, not only at the next nightly reset
          if (!isStopping()) {
            retry = setTimeout(() => void reset("retry after a failed reset"), 15 * 60_000);
            retry.unref();
          }
          return;
        }
        await sleep(30_000 * attempt);
      }
    }
    // together, with no await between: no reader sees the new phase with the old id, or the other way round
    cur = run;
    shownChainId = run.chainId;
    everUp = true;
    phase = "up";
    detail = "";
    lastReset = new Date();
    run.faucet.open = true;
    run.lister.start();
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
    filter: { ...DEFAULT_FILTER, maxTxGas: cfg.maxTxGas },
    limits: DEFAULT_LIMITS,
    maxBodyBytes: cfg.maxBodyBytes,
    trustProxy: cfg.trustProxy,
    corsOrigin: cfg.corsOrigin,
    faucetOrigins: cfg.faucetOrigins,
    phase: () => phase,
    page: async (publicUrl, notice) => renderPage({
      chainId: shownChainId, publicUrl, phase, detail, height: phase === "up" ? await height() : null,
      resetAt: cfg.resetAt, nextReset: next, lastReset,
      dripUgnot: cfg.dripUgnot, dripsPerClient: cfg.dripsPerClient, dripGapSec: cfg.dripGapSec, dripsPerHour: cfg.dripsPerHour, floatLeft: await floatLeft(),
      rooms: current()?.lister.rooms ?? [], decisions: current()?.lister.decisions ?? new Map(), methods: ALLOWED_METHODS, maxTxGas: cfg.maxTxGas,
      admin: current()?.keys.admin ?? "",
      ...(notice ? { notice } : {}),
    }),
    health: async () => ({
      chainId: shownChainId, phase, height: phase === "up" ? await height() : null,
      nextReset: next.toISOString(), lastReset: lastReset?.toISOString() ?? null,
      rooms: current()?.lister.rooms.length ?? 0, listed: current()?.lister.rooms.filter((r) => r.listed).length ?? 0,
      faucet: { dripUgnot: cfg.dripUgnot.toString(), sent: current()?.faucet.sent ?? 0, leftUgnot: (await floatLeft())?.toString() ?? null },
    }),
    drip: async (address, client) => {
      const r = current();
      return r === null ? RESETTING : r.faucet.drip(address, client);
    },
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
    await current()?.lister.stop();
    if (node !== null) await stopNode(node);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  // an operator's "wipe it now"; the nightly schedule is unchanged
  process.on("SIGHUP", () => {
    if (resetting) log("sandbox: SIGHUP during a reset; ignored");
    else void reset("SIGHUP");
  });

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

