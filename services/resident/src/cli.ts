#!/usr/bin/env node
// warren-resident: setup, status and run for Warren's reference AI resident.
// The running bot holds only the session key from its state file; the
// operator's master key never enters this process (except the throwaway
// master `setup --auto` makes on a local gnodev, which is not saved).

import { parseArgs } from "node:util";

import { createRpc, gnot, type Rpc } from "@warren/session-signer";

import { claudeBrain, sdkCreate } from "./brain/claude.ts";
import { scriptedBrain } from "./brain/scripted.ts";
import { personaOf, type Brain } from "./brain/types.ts";
import { residentSender, stopOf } from "./chain/sender.ts";
import { worldReader } from "./chain/world.ts";
import {
  DEFAULT_EXPIRES, DEFAULT_MODEL, DEFAULT_SPEND_LIMIT_UGNOT, DEFAULT_SPEND_PERIOD_SEC, NETWORKS, WORLD, brainFromEnv, checkLimits,
  durationSec, isLocalRpc, limitsFromEnv, type Network, type RunLimits,
} from "./config.ts";
import { runResident, type EndReason } from "./loop.ts";
import { dataDirFor, defaultStatePath, pubKeyBech32, readState, sessionKeyOf, setMaster, type ResidentState } from "./state.ts";
import { autoLocal, createState, operatorCommands, revokeCommand } from "./setup.ts";
import { fileStore } from "./store.ts";

const HELP = `warren-resident: Warren's reference AI resident (a declared [AI] player)

  setup     make a session key and print the operator's gnokey commands
  status    check the player, the [AI] declaration and the session on chain (read only)
  commands  print the operator's commands again, and the one that revokes the session
  run       play: read the room, decide, send one command at a time

setup
  --network local|onyx|mainnet   (default local)     --rpc URL, --chain-id ID   override the network
  --state PATH       state file (default $RESIDENT_STATE or ${defaultStatePath()})
  --name NAME        player name (default wick)       --model M   declared model (default $RESIDENT_MODEL or ${DEFAULT_MODEL})
  --operator TEXT    who runs it (declared on chain)  --kind K    resident kind (default llm)
  --spend-limit U    ugnot per period (default ${DEFAULT_SPEND_LIMIT_UGNOT.toString()})   --spend-period S  seconds (default ${String(DEFAULT_SPEND_PERIOD_SEC)}, 0 = never refills)
  --expires D        session lifetime, e.g. 72h, 3d (default ${DEFAULT_EXPIRES})
  --master ADDR      the operator's account (needed unless --auto)   --key-name K   the operator's gnokey key name, for the printed commands
  --auto             local gnodev only: do the three steps with a throwaway master funded by gnodev's public test1 key
  --force            replace an existing state file

run
  --state PATH  --data DIR (default: next to the state file)   --brain auto|claude|scripted (default $RESIDENT_BRAIN or auto)
  --min-interval S --max-interval S (default 30..60)   --poll S (15)   --wander-after S (480)   --daily-actions N (120)
  --max-actions N  --max-runtime D (e.g. 10m)          stop after that many commands, or that long

Environment: ANTHROPIC_API_KEY (else the scripted brain), RESIDENT_MODEL, RESIDENT_EFFORT, RESIDENT_* limits (see README).
`;

function out(s = ""): void {
  process.stdout.write(`${s}\n`);
}

function networkOf(name: string, rpc: string | undefined, chainId: string | undefined): Network {
  const base = NETWORKS[name];
  if (!base) throw new Error(`unknown network ${name}: use local, onyx or mainnet (and --rpc/--chain-id for another)`);
  return { ...base, rpc: rpc ?? base.rpc, chainId: chainId ?? base.chainId };
}

function statePathOf(v: string | undefined): string {
  return v ?? process.env["RESIDENT_STATE"] ?? defaultStatePath();
}

async function setup(args: string[]): Promise<number> {
  const { values: v } = parseArgs({
    args,
    options: {
      network: { type: "string", default: "local" }, rpc: { type: "string" }, "chain-id": { type: "string" }, world: { type: "string" },
      state: { type: "string" }, name: { type: "string", default: "wick" }, model: { type: "string" }, operator: { type: "string" },
      kind: { type: "string", default: "llm" }, "spend-limit": { type: "string" }, "spend-period": { type: "string" },
      expires: { type: "string", default: DEFAULT_EXPIRES }, master: { type: "string" }, "key-name": { type: "string", default: "<your-key>" },
      auto: { type: "boolean", default: false }, force: { type: "boolean", default: false },
    },
  });
  const network = { ...networkOf(v.network, v.rpc, v["chain-id"]), world: v.world ?? WORLD };
  const statePath = statePathOf(v.state);
  if (v.auto && (network.name !== "local" || !isLocalRpc(network.rpc))) throw new Error("--auto is for a local gnodev only");
  if (!v.auto && v.master === undefined) throw new Error("pass --master <your address> (the account that will Join and grant the session), or --auto on a local gnodev");
  const operator = v.operator ?? (v.auto ? "a local test run" : undefined);
  if (operator === undefined) throw new Error("pass --operator: who runs this resident, as it will be declared on chain (48 bytes at most)");
  const { state, key } = await createState({
    network, statePath, name: v.name, kind: v.kind, model: v.model ?? process.env["RESIDENT_MODEL"] ?? DEFAULT_MODEL, operator,
    spendLimitUgnot: BigInt(v["spend-limit"] ?? DEFAULT_SPEND_LIMIT_UGNOT.toString()),
    spendPeriodSec: Number(v["spend-period"] ?? String(DEFAULT_SPEND_PERIOD_SEC)), expires: v.expires,
    master: v.master ?? null, force: v.force,
  });
  out(`Wrote the session key to ${statePath} (mode 600). It holds the session key only; keep it out of any repository.`);
  out(`Session key address: ${state.session.address}`);
  out(`Session public key:  ${pubKeyBech32(key.pub)}`);
  out();
  if (v.auto) {
    const r = await autoLocal(state, key);
    await setMaster(statePath, r.master);
    out(`Local gnodev: a throwaway master ${r.master}, funded from test1, joined as ${state.name},`);
    out(`granted the session (expires ${new Date(r.expiresAt * 1000).toISOString()}) and declared the resident, in tx ${r.hash}.`);
    out("That master key was not saved: on a real network the operator keeps their own.");
    out();
    out(`Next: node services/resident/src/cli.ts run --state ${statePath}`);
    return 0;
  }
  out(`Run these with your own master key (${v["key-name"]}), in this order:`);
  out();
  for (const c of operatorCommands(state, v["key-name"])) {
    out(`# ${c.title}`);
    out(c.command);
    out();
  }
  out("# To stop the resident at once, revoke its session:");
  out(revokeCommand(state, v["key-name"]));
  out();
  out(`Then check:  node services/resident/src/cli.ts status --state ${statePath}`);
  out(`and start:   node services/resident/src/cli.ts run --state ${statePath}`);
  return 0;
}

async function commands(args: string[]): Promise<number> {
  const { values: v } = parseArgs({ args, options: { state: { type: "string" }, "key-name": { type: "string", default: "<your-key>" } } });
  const state = await readState(statePathOf(v.state));
  for (const c of operatorCommands(state, v["key-name"])) {
    out(`# ${c.title}`);
    out(c.command);
    out();
  }
  out("# Revoke the session (stops the resident at once):");
  out(revokeCommand(state, v["key-name"]));
  return 0;
}

function rpcFor(state: ResidentState, override: string | undefined): Rpc {
  return createRpc(override ?? state.rpc);
}

async function status(args: string[]): Promise<number> {
  const { values: v } = parseArgs({ args, options: { state: { type: "string" }, rpc: { type: "string" } } });
  const path = statePathOf(v.state);
  const state = await readState(path);
  const key = sessionKeyOf(state);
  out(`state     ${path} (mode 600)`);
  out(`network   ${state.network} (${state.chainId}) ${v.rpc ?? state.rpc}`);
  out(`world     ${state.world}`);
  out(`session   ${key.address}`);
  if (state.master === null) {
    out("master    not recorded: rerun setup with --master <address>");
    return 1;
  }
  out(`master    ${state.master}`);
  const rpc = rpcFor(state, v.rpc);
  const reader = worldReader(rpc, state.world);
  const missing: string[] = [];
  const player = await reader.player(state.master);
  if (!player) {
    out("player    not joined yet");
    missing.push("Join");
  } else {
    out(`player    ${player.name}, in ${player.slug}, ${String(player.commands)} commands`);
    if (!player.resident) {
      out("resident  not declared");
      missing.push("DeclareResident");
    } else {
      const r = player.resident;
      const same = r.session === key.address;
      out(`resident  [AI] ${r.kind}, model "${r.model}", operator "${r.operator}", declared at height ${String(r.declared)}`);
      out(`          session key on the declaration: ${r.session || "(none)"} ${same ? "(this key)" : "(NOT this key: declare again)"}`);
      if (!same) missing.push("DeclareResident with this session key");
    }
  }
  const sender = residentSender({ rpc, chainId: state.chainId, master: state.master, world: state.world, key, limits: { maxDepositUgnot: 1n, maxFeeUgnot: 1n } });
  try {
    const b = await sender.budget();
    const s = b.session;
    const hours = (s.expiresAt - b.now) / 3600;
    out(`grant     expires ${new Date(s.expiresAt * 1000).toISOString()} (${hours.toFixed(1)} h left); ${gnot(b.left)} of ${gnot(s.spendLimit)} GNOT left${s.spendPeriod > 0 ? ` this ${String(s.spendPeriod)} s period` : " in all"}`);
    out(`          allow paths: ${s.allowPaths.join(", ")}`);
  } catch (e) {
    const stop = stopOf(e);
    if (!stop) throw e;
    out(`grant     ${stop.message}`);
    missing.push(stop.reason === "session-missing" ? "session create" : stop.reason);
  }
  out(missing.length === 0 ? "ready     yes" : `ready     no: ${missing.join(", ")}`);
  return missing.length === 0 ? 0 : 1;
}

/** Exit codes: 0 done or stopped on request, 10 session expired, 11 spend limit, 12 session missing, 13 not declared, 1 other. */
function exitCode(reason: EndReason): number {
  switch (reason) {
    case "done": case "aborted": case "runtime": return 0;
    case "session-expired": return 10;
    case "spend-limit": return 11;
    case "session-missing": return 12;
    case "not-declared": case "not-joined": return 13;
    default: return 1;
  }
}

function abortableSleep(signal: AbortSignal): (ms: number) => Promise<void> {
  return (ms) => new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const t = setTimeout(done, ms);
    function done(): void {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

async function run(args: string[]): Promise<number> {
  const { values: v } = parseArgs({
    args,
    options: {
      state: { type: "string" }, data: { type: "string" }, rpc: { type: "string" }, brain: { type: "string" },
      "min-interval": { type: "string" }, "max-interval": { type: "string" }, poll: { type: "string" }, "wander-after": { type: "string" },
      "daily-actions": { type: "string" }, "max-actions": { type: "string" }, "max-runtime": { type: "string" },
    },
  });
  const path = statePathOf(v.state);
  const state = await readState(path);
  if (state.master === null) throw new Error("the state file has no master address: rerun setup with --master");
  const key = sessionKeyOf(state);
  const env = limitsFromEnv(process.env);
  const n = (s: string | undefined, def: number): number => (s === undefined ? def : Number(s));
  const limits: RunLimits = checkLimits({
    ...env,
    minIntervalSec: n(v["min-interval"], env.minIntervalSec),
    maxIntervalSec: n(v["max-interval"], env.maxIntervalSec),
    pollSec: n(v.poll, env.pollSec),
    wanderAfterSec: n(v["wander-after"], env.wanderAfterSec),
    dailyActions: n(v["daily-actions"], env.dailyActions),
  });
  const rpc = rpcFor(state, v.rpc);
  const sender = residentSender({ rpc, chainId: state.chainId, master: state.master, world: state.world, key, limits: { maxDepositUgnot: limits.maxDepositUgnot, maxFeeUgnot: limits.maxFeeUgnot } });
  const reader = worldReader(rpc, state.world);
  const store = fileStore(v.data ?? dataDirFor(path));
  const persona = personaOf(state.name);
  const scripted = scriptedBrain(persona);
  const choice = v.brain ?? process.env["RESIDENT_BRAIN"] ?? "auto";
  const hasKey = (process.env["ANTHROPIC_API_KEY"] ?? process.env["ANTHROPIC_AUTH_TOKEN"] ?? "") !== "";
  let brain: Brain;
  if (choice === "scripted" || (choice === "auto" && !hasKey)) {
    brain = scripted;
    if (choice === "auto") out("No ANTHROPIC_API_KEY: the scripted lamplighter decides.");
  } else if (choice === "claude" || choice === "auto") {
    const config = brainFromEnv(process.env);
    brain = claudeBrain({
      create: sdkCreate(), config, persona, fallback: scripted,
      onUsage: (u) => { void store.journal({ kind: "llm", ...u }); },
      onError: (reason) => { out(`model: ${reason}; the scripted brain decides this turn`); },
    });
  } else {
    throw new Error("--brain is auto, claude or scripted");
  }
  const player = await reader.player(state.master);
  if (player?.resident && brain !== scripted && player.resident.model !== brainFromEnv(process.env).model) {
    out(`Note: declared model "${player.resident.model}", running ${brain.name}. Run DeclareResident again to update the declaration.`);
  }
  if (player?.resident && brain === scripted && !/script/iu.test(player.resident.model)) {
    out(`Note: declared model "${player.resident.model}", but the scripted brain is deciding.`);
  }

  const ctrl = new AbortController();
  process.once("SIGINT", () => { ctrl.abort(); });
  process.once("SIGTERM", () => { ctrl.abort(); });
  out(`${state.name} [AI] on ${state.network} (${state.chainId}); brain ${brain.name}; one command every ${String(limits.minIntervalSec)}-${String(limits.maxIntervalSec)} s, at most ${String(limits.dailyActions)} a day; max_deposit ${limits.maxDepositUgnot.toString()}ugnot`);
  const res = await runResident({
    sender, reader, brain, store, limits, name: state.name,
    now: () => Date.now(), sleep: abortableSleep(ctrl.signal), rng: Math.random,
    log: (line) => { out(`[${new Date().toISOString().slice(11, 19)}] ${line}`); },
    signal: ctrl.signal,
    ...(v["max-actions"] !== undefined ? { maxActions: Number(v["max-actions"]) } : {}),
    ...(v["max-runtime"] !== undefined ? { maxRuntimeMs: durationSec(v["max-runtime"]) * 1000 } : {}),
  });
  return exitCode(res.reason);
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "setup": return setup(rest);
    case "status": return status(rest);
    case "commands": return commands(rest);
    case "run": return run(rest);
    case undefined: case "help": case "--help": case "-h":
      out(HELP);
      return 0;
    default:
      out(HELP);
      return 2;
  }
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e: unknown) => {
    process.stderr.write(`warren-resident: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  },
);
