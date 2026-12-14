// warren-guestpass: the operator's commands for a guest pass pool.
//
//   init                 make a sponsor file (a new mnemonic, mode 600) and print the addresses to fund and publish
//   addresses            print the public list of pool addresses (and write it to GUESTPASS_LIST)
//   status               the float, the burn, and every account
//   mint <n>             lend n passes now and print each one's code, once (tools/guestpass/mint.mts)
//   serve                the dispenser: HTTP API, sweeper and watcher
//   sweep                one pass of the sweeper (expired passes, stray sessions, staging)
//   release <n|all>      end account n's pass (or every pass) now: revoke every session, Leave
//   close [--drain]      release every account; --drain sends their GNOT back to the treasury
//
// Settings come from GUESTPASS_* variables (src/config.ts); flags such as
// --rpc, --chain-id, --state, --sponsor-file, --kind, --cap-ugnot, --ttl and
// --accounts override them. The sponsor's words are read from the file
// GUESTPASS_SPONSOR_FILE names and are never printed.
//
// For the Onyx test network and a local gnodev only: the pool's accounts are
// team-funded and are not users (config.ts refuses mainnet's chain id).

import { open, writeFile } from "node:fs/promises";
import { newSessionKey } from "@warren/session-signer";
import { liveChain } from "./chain.ts";
import { encodePassCode, passLink } from "./codes.ts";
import { ConfigError, loadConfig, type ServiceConfig } from "./config.ts";
import { Pool, PoolError } from "./pool.ts";
import { dispenser } from "./server.ts";
import { createSponsorFile, readSponsor, SponsorFileError } from "./sponsor.ts";
import { fileStore, StoreError, type Store } from "./store.ts";
import { watch } from "./watch.ts";

const FLAG_KEYS: Readonly<Record<string, string>> = {
  "--network": "NETWORK", "--rpc": "RPC", "--chain-id": "CHAIN_ID", "--indexer": "INDEXER", "--state": "STATE", "--sponsor-file": "SPONSOR_FILE",
  "--list": "LIST", "--kind": "KIND", "--cap-ugnot": "CAP_UGNOT", "--ttl": "TTL", "--accounts": "ACCOUNTS", "--port": "PORT", "--host": "HOST",
  "--floor-ugnot": "FLOOR_UGNOT", "--prepared": "PREPARED",
};

function parse(argv: readonly string[]): { pos: string[]; over: Record<string, string>; bools: Set<string>; app: string; out: string } {
  const pos: string[] = [];
  const over: Record<string, string> = {};
  const bools = new Set<string>();
  let app = "";
  let out = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    const k = FLAG_KEYS[a];
    if (k !== undefined) over[k] = argv[++i] ?? "";
    else if (a === "--app") app = argv[++i] ?? "";
    else if (a === "--out") out = argv[++i] ?? "";
    else if (a.startsWith("--")) bools.add(a);
    else pos.push(a);
  }
  return { pos, over, bools, app, out };
}

const stamp = (): string => new Date().toISOString();
const log = (line: string): void => { console.log(`${stamp()} ${line}`); };
const gnot = (u: string | bigint): string => (Number(u) / 1e6).toFixed(6);

async function openPool(cfg: ServiceConfig, needState = true): Promise<{ pool: Pool; store: Store }> {
  if (needState && cfg.statePath === "") throw new ConfigError("set GUESTPASS_STATE to the pool's state file");
  const sponsor = await readSponsor(cfg.sponsorFile);
  const chain = liveChain(cfg.rpc, cfg.chainId, cfg.world);
  await chain.status();
  const store = fileStore(cfg.statePath);
  await store.lock();
  try {
    return { pool: await Pool.open(chain, sponsor, store, cfg.pool, log), store };
  } catch (e) {
    await store.unlock();
    throw e;
  }
}

async function writeList(cfg: ServiceConfig, pool: Pool): Promise<void> {
  if (cfg.listPath === "") return;
  await writeFile(cfg.listPath, `${JSON.stringify(pool.publicList(), null, 2)}\n`);
}

async function status(pool: Pool): Promise<void> {
  const r = await pool.report();
  console.log(`${r.world} on ${r.chainId}: ${r.kind} passes from ${r.start}, cap ${gnot(r.capUgnot)} GNOT, ${String(r.ttlSec)} s`);
  console.log(`float ${gnot(r.floatUgnot)} GNOT (floor ${gnot(r.floorUgnot)}${r.belowFloor ? ", BELOW THE FLOOR: no passes are lent" : ""}); treasury ${r.treasury.address} ${gnot(r.treasury.ugnot)}`);
  console.log(`drawn by live passes ${gnot(r.drawnUgnot)}; burn ${gnot(r.burn.totalUgnot)} in all, ${gnot(r.burn.todayUgnot)} today, ${gnot(r.burn.perClosedPassUgnot)} per closed pass`);
  console.log(`passes: ${String(r.passes.total)} in all, ${String(r.passes.today)} today; live ${String(r.passes.live)}, ready ${String(r.passes.ready)}, idle ${String(r.passes.idle)}, needing care ${String(r.passes.held)}`);
  console.log(`watcher: next height ${String(r.watch.from)}, ${String(r.watch.lag)} blocks behind; stagings failed in a row: ${String(r.stagingFailures)}`);
  for (const a of r.accounts) {
    const l = a.lease ? ` lease ${a.lease.id} (${a.lease.source}) spent ${gnot(a.lease.spendUsed)}/${gnot(a.lease.spendLimit)} until ${String(a.lease.expiresAt)}` : "";
    console.log(`  ${String(a.index).padStart(2)} ${a.address} ${a.status.padEnd(9)} ${gnot(a.ugnot)} ${a.name}${l}${a.note !== "" ? `  (${a.note})` : ""}`);
  }
}

async function serve(cfg: ServiceConfig): Promise<number> {
  const { pool, store } = await openPool(cfg);
  const float = await pool.float(true);
  if (float < cfg.pool.floorUgnot) {
    console.error(`the pool holds ${gnot(float)} GNOT, below its floor of ${gnot(cfg.pool.floorUgnot)}: fund the treasury ${pool.treasury} first`);
    await store.unlock();
    return 3;
  }
  await writeList(cfg, pool);
  const stop = new AbortController();
  const server = dispenser(pool, { allowOrigin: cfg.allowOrigin, trustHeader: cfg.trustHeader, salt: pool.clientSalt }, log);
  await new Promise<void>((ok) => server.listen(cfg.port, cfg.host, ok));
  log(`dispensing ${cfg.pool.kind} passes on http://${cfg.host}:${String(cfg.port)} for ${cfg.world} on ${cfg.chainId}; float ${gnot(float)} GNOT`);
  let sweeping = Promise.resolve();
  const sweepOnce = (): void => {
    sweeping = sweeping.then(async () => {
      for (const line of await pool.sweep().catch((e: unknown) => [`sweep: ${e instanceof Error ? e.message : String(e)}`])) log(`sweep: ${line}`);
      await writeList(cfg, pool).catch(() => undefined);
    });
  };
  sweepOnce();
  const timer = setInterval(sweepOnce, cfg.sweepSec * 1000);
  // If the watcher stops, the dispenser stops lending once it falls
  // GUESTPASS_MAX_WATCH_LAG blocks behind (pool.ts checkWatcher).
  const watching = watch(pool, { rpc: cfg.rpc, indexer: cfg.indexer, signal: stop.signal }, log).catch((e: unknown) => {
    log(`WATCHER STOPPED: ${e instanceof Error ? e.message : String(e)}. No pass is lent once it is ${String(cfg.pool.maxWatchLag)} blocks behind; restart serve.`);
  });
  await new Promise<void>((ok) => {
    process.once("SIGINT", ok);
    process.once("SIGTERM", ok);
  });
  log("stopping; live passes stay live until they expire (the next sweep releases them), or run close");
  clearInterval(timer);
  stop.abort();
  server.close();
  await Promise.allSettled([sweeping, watching]);
  await store.unlock();
  return 0;
}

/**
 * Lends n passes and writes each code the moment its pass is lent: to the
 * terminal, or appended to a new file (mode 600, created before the first
 * lend) with --out. If lend k of n fails, the k - 1 codes already lent are
 * on the screen or in the file, never lost with their live passes.
 */
async function mint(cfg: ServiceConfig, n: number, app: string, out: string): Promise<void> {
  const { pool, store } = await openPool(cfg);
  let file: Awaited<ReturnType<typeof open>> | null = null;
  let made = 0;
  try {
    if (out !== "") file = await open(out, "wx", 0o600);
    for (let i = 0; i < n; i++) {
      const key = newSessionKey();
      const { pass } = await pool.issue({ pub: key.pub, client: "", source: "minted", prepareNow: true });
      const code = encodePassCode(pass.chainId, pass.master, key);
      const line = `${pass.name} on ${pass.master}: ${pass.kind} from ${pass.start}, cap ${gnot(pass.spendLimit)} GNOT, until chain time ${String(pass.expiresAt)} (${new Date(pass.expiresAt * 1000).toISOString()})\n  ${app !== "" ? passLink(app, code) : code}`;
      if (file) {
        await file.appendFile(`${line}\n`);
        await file.sync();
      } else {
        console.log(line);
      }
      made++;
    }
    if (out !== "") console.log(`${String(n)} pass codes written to ${out} (mode 600). Each is a key: hand it to one person, in private.`);
    else console.log("Each code above is a key: hand it to one person, in private. It is not stored anywhere.");
  } catch (e) {
    if (made > 0) {
      console.error(`${String(made)} of ${String(n)} passes were lent before this failure; their codes are ${out !== "" ? `in ${out}` : "above"}. They stay live until they expire or you release them.`);
    }
    throw e;
  } finally {
    await file?.close();
    await writeList(cfg, pool).catch(() => undefined);
    await store.unlock();
  }
}

export async function main(argv: readonly string[]): Promise<number> {
  const { pos, over, bools, app, out } = parse(argv);
  const cmd = pos[0] ?? "";
  const cfg = loadConfig(process.env, over);
  switch (cmd) {
    case "init": {
      const s = await createSponsorFile(cfg.sponsorFile);
      console.log(`sponsor file written to ${cfg.sponsorFile} (mode 600). Keep it off any shared disk.`);
      console.log(`treasury (fund this one): ${s.treasury.address}`);
      console.log(`pool accounts 1..${String(cfg.pool.size)} (publish these):`);
      for (const a of await s.addresses(cfg.pool.size)) console.log(`  ${a}`);
      return 0;
    }
    case "addresses": {
      const { pool, store } = await openPool(cfg);
      try {
        await writeList(cfg, pool);
        console.log(JSON.stringify(pool.publicList(), null, 2));
      } finally {
        await store.unlock();
      }
      return 0;
    }
    case "status": {
      const { pool, store } = await openPool(cfg);
      try {
        await status(pool);
      } finally {
        await store.unlock();
      }
      return 0;
    }
    case "mint": {
      const n = Number(pos[1] ?? "1");
      if (!Number.isSafeInteger(n) || n < 1 || n > 64) throw new ConfigError("mint takes a count from 1 to 64");
      await mint(cfg, n, app, out);
      return 0;
    }
    case "serve":
      return serve(cfg);
    case "sweep":
    case "release":
    case "close": {
      const { pool, store } = await openPool(cfg);
      try {
        let lines: string[];
        if (cmd === "sweep") lines = await pool.sweep();
        else if (cmd === "close" || pos[1] === "all") lines = await pool.close(cmd === "close" && bools.has("--drain"));
        else {
          const c = await pool.release(Number(pos[1]), "ended by the operator");
          lines = [c ? `released ${c.account} (${c.name}): burn ${c.burn} ugnot` : "nothing to release"];
        }
        for (const l of lines) log(l);
        await writeList(cfg, pool);
      } finally {
        await store.unlock();
      }
      return 0;
    }
    default:
      console.log("usage: warren-guestpass init | addresses | status | mint <n> [--app <url>] [--out <file>] | serve | sweep | release <n|all> | close [--drain]");
      return cmd === "" || cmd === "help" ? 0 : 2;
  }
}

/** The message and exit code for a failure: 2 for a refusal with a known cause, 1 for anything else. */
export function failure(e: unknown): { message: string; code: number } {
  const known = e instanceof ConfigError || e instanceof SponsorFileError || e instanceof StoreError || e instanceof PoolError;
  return { message: e instanceof Error ? e.message : String(e), code: known ? 2 : 1 };
}
