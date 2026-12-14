#!/usr/bin/env node
// warren-mcp: setup, status, serve and table. The server holds only the
// session key in its state file; the operator's main key never enters this
// process (except the throwaway main key `setup --auto` makes on a local
// gnodev, which is never saved).

import { join } from "node:path";
import { parseArgs } from "node:util";

import { createRpc, gnot } from "@warren/session-signer";

import {
  DEFAULT_CAPS, DEFAULT_EXPIRES, DEFAULT_SPEND_LIMIT_UGNOT, DEFAULT_SPEND_PERIOD_SEC, capsFromEnv, network, type Network,
} from "./config.ts";
import { guard } from "./guard.ts";
import { serveStdio } from "./mcp.ts";
import { worldReader } from "./reads.ts";
import { sessionSender } from "./sender.ts";
import { MEMO, buildServer, type Agent } from "./server.ts";
import { autoLocal, checkAutoTarget, createState, operatorCommands, revokeCommand, throwawayMaster } from "./setup.ts";
import { dataDirFor, readState, sessionKeyOf } from "./state.ts";
import { census, censusMarkdown } from "./table.ts";

const HELP = `warren-mcp: Warren for AI agents, over the Model Context Protocol (stdio)

  setup    make a session key and print the operator's gnokey commands (Join, session, DeclareResident)
  status   check the player, the AI declaration and the session on chain (read only)
  revoke   print the gnokey command that revokes the session
  reset-failures   clear the stop after repeated failures (read data/journal.jsonl first)
  serve    run the MCP server on stdin/stdout
  table    print the table of declared AI and undeclared players (read only)

setup
  --state PATH       state file to write (mode 600; never commit it)
  --network local|onyx|mainnet (default local)   --rpc URL   --chain-id ID
  --name NAME        the agent's player name      --model M     the model it runs (declared on chain)
  --operator TEXT    who runs it (declared)       --kind K      resident kind (default llm)
  --master ADDR      your main account's public g1 address (not needed with --auto)
  --key-name K       your gnokey key name, for the printed commands (default: mykey)
  --spend-limit U    ugnot (default ${DEFAULT_SPEND_LIMIT_UGNOT.toString()})   --spend-period S (default ${String(DEFAULT_SPEND_PERIOD_SEC)}: the limit is for the session's life)
  --expires D        session lifetime, e.g. 24h, 3d (default ${DEFAULT_EXPIRES}; at most 7d)
  --auto             local gnodev only: a throwaway main key funded by gnodev's public test1 key does the three steps
  --force            replace an existing state file

serve
  --state PATH       play with this state file's session key; without it the server only reads
  --network, --rpc   (read-only mode, without --state)
  --allow-mainnet    let warren_do send on mainnet (off by default: there the server only reads)

table
  --network local|onyx|mainnet   --rpc URL   --indexer URL|none   --from HEIGHT   --team name,name   --json

Caps (environment, never above the web client's own): WARREN_MCP_MAX_DEPOSIT_UGNOT (default ${DEFAULT_CAPS.maxDepositUgnot.toString()}, at most 500000),
WARREN_MCP_MAX_FEE_UGNOT (${DEFAULT_CAPS.maxFeeUgnot.toString()}), WARREN_MCP_DAILY_COMMANDS (${String(DEFAULT_CAPS.dailyCommands)}), WARREN_MCP_DAILY_SPEND_UGNOT (${DEFAULT_CAPS.dailySpendUgnot.toString()}),
WARREN_MCP_MIN_INTERVAL_S (${String(DEFAULT_CAPS.minIntervalSec)}), WARREN_MCP_SPEECH_INTERVAL_S (${String(DEFAULT_CAPS.speechIntervalSec)}), WARREN_MCP_MAX_FAILURES (${String(DEFAULT_CAPS.maxFailures)}).
`;

function out(s = ""): void {
  process.stdout.write(`${s}\n`);
}

function err(s: string): void {
  process.stderr.write(`${s}\n`);
}

const OPTIONS = {
  state: { type: "string" },
  network: { type: "string" },
  rpc: { type: "string" },
  "chain-id": { type: "string" },
  indexer: { type: "string" },
  name: { type: "string" },
  model: { type: "string" },
  operator: { type: "string" },
  kind: { type: "string" },
  master: { type: "string" },
  "key-name": { type: "string" },
  "spend-limit": { type: "string" },
  "spend-period": { type: "string" },
  expires: { type: "string" },
  auto: { type: "boolean" },
  force: { type: "boolean" },
  "allow-mainnet": { type: "boolean" },
  from: { type: "string" },
  team: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean" },
} as const;

async function agentFrom(statePath: string, allowMainnet: boolean): Promise<{ net: Network; agent: Agent }> {
  const state = await readState(statePath);
  const net = network(state.network, { rpc: state.rpc, chainId: state.chainId });
  const caps = capsFromEnv(process.env);
  const rpc = createRpc(state.rpc);
  const sender = sessionSender({
    rpc, rpcUrl: state.rpc, chainId: state.chainId, master: state.master, world: state.world, key: sessionKeyOf(state),
    limits: { maxDepositUgnot: caps.maxDepositUgnot, maxFeeUgnot: caps.maxFeeUgnot }, memo: MEMO,
  });
  const mainnet = state.chainId === "gnoland-1";
  const writes = !mainnet || allowMainnet;
  return {
    net,
    agent: {
      state, sender, caps, guard: guard(caps, dataDirFor(statePath)), writes,
      ...(writes ? {} : { writesOff: "this is mainnet, and the server was not started with --allow-mainnet" }),
    },
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const { values: v } = parseArgs({ args: [...rest], options: OPTIONS, strict: true, allowPositionals: false });
  if (cmd === undefined || cmd === "help" || v.help === true) {
    out(HELP);
    return 0;
  }

  switch (cmd) {
    case "setup": {
      if (v.state === undefined) throw new Error("--state PATH is required");
      const net = network(v.network ?? "local", { rpc: v.rpc, chainId: v["chain-id"] });
      const auto = v.auto === true;
      // Refuse a node --auto may not sign for before a state file is written.
      if (auto) await checkAutoTarget(net.rpc);
      const masterKey = auto ? throwawayMaster() : null;
      const { state, key } = await createState({
        network: net, statePath: v.state, name: v.name ?? "", kind: v.kind ?? "llm", model: v.model ?? "", operator: v.operator ?? "",
        spendLimitUgnot: BigInt(v["spend-limit"] ?? DEFAULT_SPEND_LIMIT_UGNOT.toString()),
        spendPeriodSec: Number(v["spend-period"] ?? String(DEFAULT_SPEND_PERIOD_SEC)),
        expires: v.expires ?? DEFAULT_EXPIRES, master: masterKey?.address ?? v.master ?? "", force: v.force === true,
      });
      out(`Wrote ${v.state} (mode 600): the session key ${state.session.address} and nothing else secret.`);
      if (masterKey !== null) {
        const r = await autoLocal(state, key, masterKey);
        out(`Local chain: ${r.master} joined as ${state.name}, granted the session (expires ${new Date(r.expiresAt * 1000).toISOString()}) and declared it an AI resident; tx ${r.hash}.`);
        out(`Serve it with: warren-mcp serve --state ${v.state}`);
        return 0;
      }
      const keyName = v["key-name"] ?? "mykey";
      out("\nRun these with your own main key (gnokey), in order:\n");
      for (const c of operatorCommands(state, keyName)) out(`# ${c.title}\n${c.command}\n`);
      out(`# To stop the server's key at any time:\n${revokeCommand(state, keyName)}\n`);
      out(`Then: warren-mcp status --state ${v.state}`);
      return 0;
    }
    case "revoke": {
      if (v.state === undefined) throw new Error("--state PATH is required");
      out(revokeCommand(await readState(v.state), v["key-name"] ?? "mykey"));
      return 0;
    }
    case "reset-failures": {
      if (v.state === undefined) throw new Error("--state PATH is required");
      await readState(v.state);
      const g = guard(capsFromEnv(process.env), dataDirFor(v.state));
      const before = (await g.counters()).failures;
      await g.resetFailures();
      out(`Cleared ${String(before)} failure${before === 1 ? "" : "s"} in a row; warren_do may send again. The journal is ${join(dataDirFor(v.state), "journal.jsonl")}.`);
      return 0;
    }
    case "status": {
      if (v.state === undefined) throw new Error("--state PATH is required");
      const { net, agent } = await agentFrom(v.state, v["allow-mainnet"] === true);
      const spec = buildServer({ network: net, reader: worldReader(createRpc(net.rpc), net.world), agent });
      const status = spec.tools.find((t) => t.name === "warren_status");
      if (status === undefined) throw new Error("no status tool");
      const r = await status.handler({});
      out(r.content.map((c) => c.text).join("\n"));
      return r.structuredContent?.["ready"] === true ? 0 : 13;
    }
    case "serve": {
      let net: Network;
      let agent: Agent | null = null;
      let playerName: string | undefined;
      if (v.state !== undefined) {
        ({ net, agent } = await agentFrom(v.state, v["allow-mainnet"] === true));
        // An account that joined before setup keeps the name it joined with.
        const joined = await worldReader(createRpc(net.rpc), net.world).player(agent.state.master).catch(() => null);
        playerName = joined?.name;
        if (joined !== null && joined.name !== agent.state.name) err(`warren-mcp: the account joined as ${joined.name}, not ${agent.state.name}; the agent plays as ${joined.name}`);
        err(`warren-mcp: playing as ${playerName ?? agent.state.name} on ${net.name} with session ${agent.sender.sessionAddress}; caps ${gnot(agent.caps.maxDepositUgnot)} GNOT deposit, ${gnot(agent.caps.maxFeeUgnot)} GNOT fee a command${agent.writes ? "" : "; warren_do is off"}`);
      } else {
        net = network(v.network ?? "local", { rpc: v.rpc, chainId: v["chain-id"] });
        err(`warren-mcp: read only on ${net.name} (${net.rpc})`);
      }
      const spec = buildServer({ network: net, reader: worldReader(createRpc(net.rpc), net.world), agent, ...(playerName !== undefined ? { playerName } : {}) });
      await serveStdio(spec, process.stdin, process.stdout, err);
      return 0;
    }
    case "table": {
      const net = network(v.network ?? "local", { rpc: v.rpc, chainId: v["chain-id"], indexer: v.indexer });
      const from = v.from !== undefined ? Number(v.from) : undefined;
      if (from !== undefined && (!Number.isSafeInteger(from) || from < 1)) throw new Error("--from is a block height");
      const c = await census({
        network: net, reader: worldReader(createRpc(net.rpc), net.world),
        ...(from !== undefined ? { from } : {}),
        team: (v.team ?? "").split(",").map((s) => s.trim()).filter((s) => s !== ""),
      });
      out(v.json === true ? JSON.stringify(c, null, 2) : censusMarkdown(c));
      return 0;
    }
    default:
      err(`unknown command ${cmd}\n`);
      out(HELP);
      return 2;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    err(`warren-mcp: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  },
);
