#!/usr/bin/env node
// warren-resident: setup, status and run for Warren's reference AI resident.
// The running bot holds only the session key from its state file; the
// operator's master key never enters this process (except the throwaway
// master `setup --auto` makes on a local gnodev, which is not saved).

import { parseArgs } from "node:util";

import { createRpc, gnot, type Rpc } from "@warren/session-signer";

import Anthropic from "@anthropic-ai/sdk";

import { claudeBrain, sdkCreate, sdkLookup } from "./brain/claude.ts";
import { scriptedBrain, stockPhrases } from "./brain/scripted.ts";
import { personaOf, type Brain } from "./brain/types.ts";
import { residentSender, stopOf } from "./chain/sender.ts";
import { worldReader } from "./chain/world.ts";
import {
  DEFAULT_EXPIRES, DEFAULT_MODEL, DEFAULT_PIN, DEFAULT_SPEND_LIMIT_UGNOT, DEFAULT_SPEND_PERIOD_SEC, NETWORKS, PINNED_REPLY_RESERVE, WORLD,
  brainFromEnv, brainKindOf, checkLimits, declarationFor, declarationMismatch, durationSec, isLocalRpc, limitsFromEnv,
  type BrainKind, type Network, type RunLimits,
} from "./config.ts";
import { poolLeft, today } from "./limits.ts";
import { exitCode, runResident, span } from "./loop.ts";
import { dataDirFor, defaultStatePath, pubKeyBech32, readState, sessionKeyOf, setMaster, type ResidentState } from "./state.ts";
import { autoLocal, createState, operatorCommands, revokeCommand } from "./setup.ts";
import { fileStore } from "./store.ts";

const HELP = `warren-resident: Warren's reference AI resident (a declared [AI] player)

  setup     make a session key and print the operator's gnokey commands
  status    check the player, the [AI] declaration and the session on chain (read only), and today's budget
  commands  print the operator's commands again, and the one that revokes the session
  run       play: read the room, decide, send one command at a time

The brain is chosen once and must match the declaration on chain:
  --brain scripted   fixed rules, no model; declared kind "scripted", model "none (scripted rules)" (the default)
  --brain claude     a Claude model ($RESIDENT_MODEL, default ${DEFAULT_MODEL}); declared kind "llm" and that model
run refuses to start when the declaration on chain says anything else.

setup
  --network local|onyx|mainnet   (default local)     --rpc URL, --chain-id ID   override the network
  --state PATH       state file (default $RESIDENT_STATE or ${defaultStatePath()})
  --name NAME        player name (default wick)       --brain B   what to declare (default $RESIDENT_BRAIN or scripted)
  --model M          claude only: the model to declare (default $RESIDENT_MODEL or ${DEFAULT_MODEL})
  --operator TEXT    who runs it (declared on chain)
  --spend-limit U    ugnot per period (default ${DEFAULT_SPEND_LIMIT_UGNOT.toString()})   --spend-period S  seconds (default ${String(DEFAULT_SPEND_PERIOD_SEC)}, 0 = never refills)
  --expires D        session lifetime, e.g. 72h, 7d (default $RESIDENT_EXPIRES or ${DEFAULT_EXPIRES}; at most 30d)
  --master ADDR      the operator's account (needed unless --auto)   --key-name K   the operator's gnokey key name, for the printed commands
  --auto             local gnodev only: do the three steps with a throwaway master funded by gnodev's public test1 key
  --force            replace an existing state file

run
  --state PATH  --data DIR (default: next to the state file)   --brain scripted|claude (default $RESIDENT_BRAIN or scripted)
  --model M     claude only: the model to call (default $RESIDENT_MODEL or ${DEFAULT_MODEL}); must be the model declared
  --pin SLUG    stay in that room ($RESIDENT_PIN; ${DEFAULT_PIN} is the spawn): greet newcomers, answer questions, never walk
  --min-interval S --max-interval S (default 30..60)   --poll S (15)   --wander-after S (480)   --daily-actions N (120)
  --status-every D   a status line this often (default 15m)
  --max-actions N  --max-runtime D (e.g. 10m)          stop after that many commands, or that long

status takes --state, --brain, --model, --pin and --daily-actions as run does.

Environment: ANTHROPIC_API_KEY (claude only), RESIDENT_MODEL, RESIDENT_EFFORT, RESIDENT_* limits (see README).
Stop with Ctrl-C or SIGTERM: it finishes the step it is on, saves, prints a last status line and exits 0.
Exit codes 10 to 17 need the operator (see README): a supervisor should not restart on them.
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

function brainOf(v: string | undefined): BrainKind {
  return brainKindOf(v ?? process.env["RESIDENT_BRAIN"] ?? "scripted");
}

function modelOf(brain: BrainKind, v: string | undefined): string {
  if (brain === "scripted") {
    if (v !== undefined) throw new Error("--model is for --brain claude: a scripted resident declares model \"none (scripted rules)\"");
    return DEFAULT_MODEL;
  }
  return v ?? process.env["RESIDENT_MODEL"] ?? DEFAULT_MODEL;
}

async function setup(args: string[]): Promise<number> {
  const { values: v } = parseArgs({
    args,
    options: {
      network: { type: "string", default: "local" }, rpc: { type: "string" }, "chain-id": { type: "string" }, world: { type: "string" },
      state: { type: "string" }, name: { type: "string", default: "wick" }, model: { type: "string" }, operator: { type: "string" },
      brain: { type: "string" }, kind: { type: "string" }, "spend-limit": { type: "string" }, "spend-period": { type: "string" },
      expires: { type: "string" }, master: { type: "string" }, "key-name": { type: "string", default: "<your-key>" },
      auto: { type: "boolean", default: false }, force: { type: "boolean", default: false },
    },
  });
  if (v.kind !== undefined) throw new Error("--kind is set by --brain: scripted declares kind \"scripted\", claude declares kind \"llm\"");
  const brain = brainOf(v.brain);
  const declared = declarationFor(brain, modelOf(brain, v.model));
  const network = { ...networkOf(v.network, v.rpc, v["chain-id"]), world: v.world ?? WORLD };
  const statePath = statePathOf(v.state);
  if (v.auto && (network.name !== "local" || !isLocalRpc(network.rpc))) throw new Error("--auto is for a local gnodev only");
  if (!v.auto && v.master === undefined) throw new Error("pass --master <your address> (the account that will Join and grant the session), or --auto on a local gnodev");
  const operator = v.operator ?? (v.auto ? "a local test run" : undefined);
  if (operator === undefined) throw new Error("pass --operator: who runs this resident, as it will be declared on chain (48 bytes at most)");
  const { state, key } = await createState({
    network, statePath, name: v.name, kind: declared.kind, model: declared.model, operator,
    spendLimitUgnot: BigInt(v["spend-limit"] ?? DEFAULT_SPEND_LIMIT_UGNOT.toString()),
    spendPeriodSec: Number(v["spend-period"] ?? String(DEFAULT_SPEND_PERIOD_SEC)), expires: v.expires ?? process.env["RESIDENT_EXPIRES"] ?? DEFAULT_EXPIRES,
    master: v.master ?? null, force: v.force,
  });
  out(`Wrote the session key to ${statePath} (mode 600). It holds the session key only; keep it out of any repository.`);
  // The flags that run the brain declared: a model brain names its model, so the printed lines start the model declared.
  const brainFlags = brain === "claude" ? `--brain claude --model ${state.model}` : "--brain scripted";
  out(`It will be declared as kind "${state.kind}", model "${state.model}": run it with ${brainFlags}. The session lasts ${state.grant.expires}.`);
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
    out(`Next: node services/resident/src/cli.ts run --state ${statePath} ${brainFlags} --pin ${DEFAULT_PIN}`);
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
  out(`Then check:  node services/resident/src/cli.ts status --state ${statePath} ${brainFlags} --pin ${DEFAULT_PIN}`);
  out(`and start:   node services/resident/src/cli.ts run --state ${statePath} ${brainFlags} --pin ${DEFAULT_PIN}`);
  return 0;
}

async function commands(args: string[]): Promise<number> {
  const { values: v } = parseArgs({ args, options: { state: { type: "string" }, "key-name": { type: "string", default: "<your-key>" }, brain: { type: "string" }, model: { type: "string" } } });
  const saved = await readState(statePathOf(v.state));
  // --brain prints the DeclareResident line for that brain (to update the label before running it).
  let state = saved;
  if (v.brain !== undefined) {
    const brain = brainOf(v.brain);
    state = { ...saved, ...declarationFor(brain, modelOf(brain, v.model)) };
  }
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
  const { values: v } = parseArgs({
    args,
    options: { state: { type: "string" }, rpc: { type: "string" }, data: { type: "string" }, brain: { type: "string" }, model: { type: "string" }, pin: { type: "string" }, "daily-actions": { type: "string" } },
  });
  const path = statePathOf(v.state);
  const state = await readState(path);
  const key = sessionKeyOf(state);
  const brain = brainOf(v.brain);
  const wanted = declarationFor(brain, modelOf(brain, v.model));
  const pin = v.pin ?? process.env["RESIDENT_PIN"];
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
      const mismatch = declarationMismatch(r, wanted);
      out(mismatch === null ? `label     matches --brain ${brain}` : `label     does NOT match --brain ${brain}: ${mismatch}; run would refuse`);
      if (mismatch !== null) missing.push(`a declaration for --brain ${brain} (commands --brain ${brain}${brain === "claude" ? ` --model ${wanted.model}` : ""})`);
    }
    if (pin !== undefined) {
      const there = player.slug === pin;
      out(`pin       ${pin}: ${there ? "it stands there" : `it stands in ${player.slug}, not there; run would refuse`}`);
      if (!there) missing.push(`standing in ${pin}`);
    }
  }
  const sender = residentSender({ rpc, chainId: state.chainId, master: state.master, world: state.world, key, limits: { maxDepositUgnot: 1n, maxFeeUgnot: 1n } });
  try {
    const b = await sender.budget();
    const s = b.session;
    const hours = (s.expiresAt - b.now) / 3600;
    out(`grant     expires ${new Date(s.expiresAt * 1000).toISOString()} (${hours.toFixed(1)} h left); ${gnot(b.left)} of ${gnot(s.spendLimit)} GNOT left${s.spendPeriod > 0 ? ` this ${String(s.spendPeriod)} s period` : " in all"}`);
    out(`          allow paths: ${s.allowPaths.join(", ")}`);
    if (hours < 96) out(`          WARNING: under four days left (${span(s.expiresAt - b.now)})`);
  } catch (e) {
    const stop = stopOf(e);
    if (!stop) throw e;
    out(`grant     ${stop.message}`);
    missing.push(stop.reason === "session-missing" ? "session create" : stop.reason);
  }
  // Today's budget, from the resident's own counters (no keys in them).
  const limits = runLimits(pin !== undefined, v["daily-actions"] !== undefined ? { dailyActions: Number(v["daily-actions"]) } : {});
  const counters = today(await fileStore(v.data ?? dataDirFor(path)).loadCounters(), Date.now());
  const r = poolLeft(counters, limits, "reply", Date.now());
  out(`today     ${counters.day}: ${String(counters.actions)} of ${String(limits.dailyActions)} commands, ${gnot(BigInt(counters.spentUgnot))} of ${gnot(limits.dailySpendUgnot)} GNOT spent; replies can use ${String(r.actions)} commands / ${gnot(r.spendUgnot)} GNOT now`);
  out(missing.length === 0 ? "ready     yes" : `ready     no: ${missing.join(", ")}`);
  return missing.length === 0 ? 0 : 1;
}

/** The run's limits: environment over defaults, flags over both; pinned, everything is kept for replies unless RESIDENT_REPLY_RESERVE says otherwise. */
function runLimits(pinned: boolean, flags: Partial<Record<"minIntervalSec" | "maxIntervalSec" | "pollSec" | "wanderAfterSec" | "dailyActions", number>>): RunLimits {
  const env = limitsFromEnv(process.env);
  const reserve = pinned && (process.env["RESIDENT_REPLY_RESERVE"] ?? "") === "" ? PINNED_REPLY_RESERVE : env.replyReserve;
  return checkLimits({ ...env, ...flags, replyReserve: reserve });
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
      state: { type: "string" }, data: { type: "string" }, rpc: { type: "string" }, brain: { type: "string" }, model: { type: "string" }, pin: { type: "string" },
      "min-interval": { type: "string" }, "max-interval": { type: "string" }, poll: { type: "string" }, "wander-after": { type: "string" },
      "daily-actions": { type: "string" }, "max-actions": { type: "string" }, "max-runtime": { type: "string" }, "status-every": { type: "string" },
    },
  });
  const path = statePathOf(v.state);
  const state = await readState(path);
  if (state.master === null) throw new Error("the state file has no master address: rerun setup with --master");
  const key = sessionKeyOf(state);
  const pin = v.pin ?? (process.env["RESIDENT_PIN"] || undefined);
  if (pin !== undefined && !/^[a-z0-9][a-z0-9_.-]{0,63}$/u.test(pin)) throw new Error(`--pin takes a room's slug, such as ${DEFAULT_PIN}`);
  const n = (s: string | undefined): number | undefined => (s === undefined ? undefined : Number(s));
  const flags = Object.fromEntries(Object.entries({
    minIntervalSec: n(v["min-interval"]), maxIntervalSec: n(v["max-interval"]), pollSec: n(v.poll), wanderAfterSec: n(v["wander-after"]), dailyActions: n(v["daily-actions"]),
  }).filter(([, x]) => x !== undefined)) as Record<string, number>;
  const limits = runLimits(pin !== undefined, flags);
  const rpc = rpcFor(state, v.rpc);
  const sender = residentSender({ rpc, chainId: state.chainId, master: state.master, world: state.world, key, limits: { maxDepositUgnot: limits.maxDepositUgnot, maxFeeUgnot: limits.maxFeeUgnot } });
  const reader = worldReader(rpc, state.world);
  const store = fileStore(v.data ?? dataDirFor(path));
  const persona = personaOf(state.name);
  const kind = brainOf(v.brain);
  const model = modelOf(kind, v.model);
  let brain: Brain;
  if (kind === "scripted") {
    brain = scriptedBrain(persona);
  } else {
    let client: Anthropic;
    try {
      client = new Anthropic();
    } catch (e) {
      // The model cannot be used, and a restart would not change that: exit 14, not 1.
      log(`not starting (model-unavailable): the Anthropic client cannot be made (set ANTHROPIC_API_KEY, or sign in with \`ant auth login\`): ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`);
      return exitCode("model-unavailable");
    }
    brain = claudeBrain({
      create: sdkCreate(client), lookup: sdkLookup(client), config: { ...brainFromEnv(process.env), model }, persona, ...(pin !== undefined ? { prompt: { pinned: pin } } : {}),
      onUsage: (u) => { void store.journal({ kind: "llm", ...u }); },
    });
  }

  const ctrl = new AbortController();
  let signals = 0;
  const onSignal = (sig: NodeJS.Signals): void => {
    signals++;
    if (signals > 1) {
      log(`${sig} again: exiting now`);
      process.exit(sig === "SIGINT" ? 130 : 143);
    }
    log(`${sig}: stopping after the current step (send it again to exit at once)`);
    ctrl.abort(sig);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  log(`${state.name} [AI] on ${state.network} (${state.chainId}); brain ${brain.name}${pin !== undefined ? `; pinned to ${pin}` : "; roaming"}; one command every ${String(limits.minIntervalSec)}-${String(limits.maxIntervalSec)} s; at most ${String(limits.dailyActions)} commands and ${gnot(limits.dailySpendUgnot)} GNOT a day, ${String(Math.round(limits.replyReserve * 100))}% kept for replies; max_deposit ${limits.maxDepositUgnot.toString()}ugnot`);
  const res = await runResident({
    sender, reader, brain, store, limits, name: state.name,
    now: () => Date.now(), sleep: abortableSleep(ctrl.signal), rng: Math.random,
    log, signal: ctrl.signal, ownPhrases: stockPhrases(persona),
    statusEveryMs: durationSec(v["status-every"] ?? "15m") * 1000,
    ...(pin !== undefined ? { pin } : {}),
    ...(v["max-actions"] !== undefined ? { maxActions: Number(v["max-actions"]) } : {}),
    ...(v["max-runtime"] !== undefined ? { maxRuntimeMs: durationSec(v["max-runtime"]) * 1000 } : {}),
  });
  const code = exitCode(res.reason);
  log(`exit ${String(code)} (${res.reason})`);
  return code;
}

/** A log line with the UTC time. */
function log(line: string): void {
  out(`[${new Date().toISOString().slice(0, 19)}Z] ${line}`);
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
