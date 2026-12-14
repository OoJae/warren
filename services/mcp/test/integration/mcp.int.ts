// End to end against a local gnodev with the Warren launched (tools/launch.sh
// or web's `npm run node:dev`). Set WARREN_RPC to its RPC (default
// http://127.0.0.1:26657); any node that is not on this machine is refused,
// because these tests sign with gnodev's public test1 key.
//
//   WARREN_RPC=http://127.0.0.1:26657 npm run test:integration -w @warren/mcp
//
// What runs: setup --auto, status, the server over stdio with every tool, a
// command sent and read back from the chain (signed by the session key, with
// the deposit cap and the memo), the deposit cap refusing a command, a world
// refusal, a player that never declared itself refused, a grant wider than
// the world realm refused, the table, and, when gnokey is installed, the
// operator's printed gnokey commands from Join to revoke.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { PubKeySecp256k1, Tx } from "@gnolang/tm2-js-client";
import { decodeTx } from "@warren/feed";
import {
  WarrenTxError, callMessage, createRpc, fromBase64, grantMessage, keyFromMnemonic, keySigner, newMnemonic, newSessionKey, type AdenaMessage,
} from "@warren/session-signer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_CAPS, isLocalRpc, network } from "../../src/config.ts";
import { worldReader } from "../../src/reads.ts";
import { sessionSender } from "../../src/sender.ts";
import { MEMO } from "../../src/server.ts";
import { createState, fundFromTest1 } from "../../src/setup.ts";
import { dataDirFor, readState, sessionKeyOf } from "../../src/state.ts";
import { connect, type McpClient, type ToolCallResult } from "../support/client.ts";

const RPC = process.env["WARREN_RPC"] ?? "http://127.0.0.1:26657";
if (!isLocalRpc(RPC)) throw new Error(`WARREN_RPC=${RPC} is not a node on this machine; these tests only run against a local gnodev`);
const CLI = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const NET = network("local", { rpc: RPC, indexer: "none" });
const rpc = createRpc(RPC);
const reader = worldReader(rpc, NET.world);
const PLAY_ENV = { WARREN_MCP_MIN_INTERVAL_S: "0", WARREN_MCP_SPEECH_INTERVAL_S: "0" };

const stamp = Date.now().toString(36).slice(-6);
const NAME = `it${stamp}`;
const UNDECLARED = `iu${stamp}`;
const OPERATED = `io${stamp}`;
const WIDE = `iw${stamp}`;

let dir: string;
let statePath: string;

interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(cmd: string, args: readonly string[], o: { env?: Record<string, string>; input?: string } = {}): Promise<Run> {
  return new Promise((ok, fail) => {
    const child = spawn(cmd, [...args], { env: { ...process.env, ...o.env }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("error", fail);
    child.on("close", (code) => {
      ok({ code, stdout, stderr });
    });
    child.stdin.end(o.input ?? "");
  });
}
const cli = (args: readonly string[], env: Record<string, string> = {}): Promise<Run> => run(process.execPath, [CLI, ...args], { env });
const serve = (state: string, env: Record<string, string> = {}): Promise<McpClient> =>
  connect(process.execPath, [CLI, "serve", "--state", state], { env: { ...process.env, ...PLAY_ENV, ...env } });

function textOf(r: ToolCallResult): string {
  return r.content.map((c) => c.text ?? "").join("\n");
}

async function commandsOf(name: string): Promise<number> {
  const p = await reader.player(name);
  if (p === null) throw new Error(`no player ${name}`);
  return p.commands;
}

/** The raw bytes of a committed tx, from the node's tx method. */
async function rawTx(hash: string): Promise<Uint8Array> {
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { hash } }) });
  const body = (await res.json()) as { result?: { tx?: string } };
  if (typeof body.result?.tx !== "string") throw new Error(`tx ${hash} not found`);
  return fromBase64(body.result.tx);
}

beforeAll(async () => {
  const st = await rpc.status();
  if (st.chainId !== "dev") throw new Error(`the node at ${RPC} is on chain ${st.chainId}; setup --auto needs gnodev's chain dev`);
  const w = await reader.worldView();
  if (w.rooms === 0) throw new Error("the world has no rooms: launch the Warren first (tools/launch.sh)");
  dir = await mkdtemp(join(tmpdir(), "warren-mcp-int-"));
  statePath = join(dir, "agent", "state.json");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("an agent through warren-mcp", () => {
  let client: McpClient;

  it("setup --auto joins, grants a session and declares the player; status says ready", async () => {
    const s = await cli(["setup", "--state", statePath, "--network", "local", "--rpc", RPC, "--name", NAME, "--model", "integration-test", "--operator", "warren-mcp tests", "--auto"]);
    expect(s.stderr).toBe("");
    expect(s.code).toBe(0);
    expect(s.stdout).toContain(`joined as ${NAME}, granted the session`);
    const status = await cli(["status", "--state", statePath]);
    expect(status.stdout).toContain("Declared AI resident with this session key: yes");
    expect(status.stdout).toContain("Writes: ready");
    expect(status.code).toBe(0);
  });

  it("serves every tool over stdio, and the world shows the player as a declared AI", async () => {
    client = await serve(statePath);
    expect(client.initialize["serverInfo"]).toMatchObject({ name: "warren-mcp" });
    expect(String(client.initialize["instructions"])).toContain(`You play as ${NAME}, a declared AI resident`);
    const list = (await client.request("tools/list")) as { tools: { name: string }[] };
    expect(list.tools.map((t) => t.name)).toEqual(["warren_world", "warren_room", "warren_player", "warren_players", "warren_status", "warren_look", "warren_do"]);

    const world = await client.call("warren_world");
    expect((world.structuredContent?.["world"] as { rooms: number }).rooms).toBeGreaterThan(0);
    const room = await client.call("warren_room", { room: "commons" });
    expect(room.isError).toBeFalsy();
    expect(textOf(room)).toContain("<untrusted_world_text>");
    const players = await client.call("warren_players");
    expect(players.structuredContent?.["players"]).toContainEqual({ name: NAME, ai: true, solved: 0, commands: 0 });
    const state = await readState(statePath);
    const me = await client.call("warren_player", { name: NAME });
    expect((me.structuredContent?.["player"] as { resident: { session: string; kind: string; model: string } }).resident).toMatchObject({ session: state.session.address, kind: "llm", model: "integration-test" });
    const status = await client.call("warren_status");
    expect(status.structuredContent).toMatchObject({ ready: true, declared: true, sessionOk: true, writes: true });
    const look = await client.call("warren_look");
    expect(look.isError).toBeFalsy();
    expect(textOf(look)).toContain("Commons");
    // The players page itself carries the badge.
    expect(await reader.render("players")).toContain(`[${NAME}](/r/nym-warren001/world/v1:@${NAME}) \`AI\`**`);
  });

  it("a dry run sends nothing", async () => {
    const before = await commandsOf(NAME);
    const r = await client.call("warren_do", { command: "look", dry_run: true });
    expect(r.structuredContent).toMatchObject({ sent: false });
    expect(Number(r.structuredContent?.["gasSimulated"])).toBeGreaterThan(1_000_000);
    expect(await commandsOf(NAME)).toBe(before);
  });

  it("sends a say signed by the session key, with the deposit cap and the memo, and the room labels it [AI]", async () => {
    const before = await commandsOf(NAME);
    const words = `hello from ${NAME}, an integration test`;
    const r = await client.call("warren_do", { command: `'${words}` });
    expect(textOf(r)).toMatch(/^Sent "'hello/u);
    const sc = r.structuredContent ?? {};
    expect(sc["sent"]).toBe(true);
    const hash = String(sc["hash"]);
    console.log(`measured: a say through warren-mcp: gas ${String(sc["gasUsed"])} used of ${String(sc["gasWanted"])} wanted; fee ${String(sc["feeUgnot"])} ugnot; deposit ${String(sc["depositUgnot"])} ugnot`);
    expect(await commandsOf(NAME)).toBe(before + 1);

    const commons = await reader.room("commons");
    expect(commons?.log).toContainEqual(expect.objectContaining({ name: NAME, kind: "say", text: words, agent: true }));

    const raw = await rawTx(hash);
    const state = await readState(statePath);
    const tx = Tx.decode(raw);
    expect(tx.signatures).toHaveLength(1);
    expect(tx.signatures[0]?.session_addr).toBe(state.session.address);
    expect(PubKeySecp256k1.decode(tx.signatures[0]?.pub_key?.value ?? new Uint8Array()).key).toEqual(sessionKeyOf(state).pub);
    const { msgs, memo } = decodeTx(raw);
    expect(memo).toBe(MEMO);
    expect(msgs).toEqual([{ kind: "call", caller: state.master, pkgPath: NET.world, func: "Do", args: [`'${words}`], send: "", maxDeposit: `${DEFAULT_CAPS.maxDepositUgnot.toString()}ugnot` }]);

    const journal = await readFile(join(dataDirFor(statePath), "journal.jsonl"), "utf8");
    expect(journal).toContain(`"hash":"${hash}"`);
    expect(journal).not.toMatch(/privKey|priv_key|mnemonic/iu);
  });

  it("refuses give and drop without simulating them", async () => {
    const before = await commandsOf(NAME);
    for (const c of ["give feather to ada", "drop feather", "put down feather"]) {
      const r = await client.call("warren_do", { command: c });
      expect(r.isError).toBe(true);
      expect(textOf(r)).toMatch(/^Not sent: "(give|drop|put)" moves what the player holds/u);
    }
    expect(await commandsOf(NAME)).toBe(before);
  });

  it("refuses a command whose deposit is over the cap, and sends nothing", async () => {
    // Find a command that stores something, from dry runs.
    let command = "";
    let deposit = 0n;
    for (const c of ["talk to warden", `'a line for the room's log from ${NAME}`, "read riddle"]) {
      const r = await client.call("warren_do", { command: c, dry_run: true });
      const dep = r.structuredContent?.["depositUgnot"];
      const d = typeof dep === "string" ? BigInt(dep) : 0n;
      if (d > 0n) {
        command = c;
        deposit = d;
        break;
      }
    }
    expect(deposit).toBeGreaterThan(0n);
    console.log(`measured: "${command}" would store ${deposit.toString()} ugnot of deposit`);
    const capped = await serve(statePath, { WARREN_MCP_MAX_DEPOSIT_UGNOT: (deposit - 1n).toString() });
    try {
      const before = await commandsOf(NAME);
      const r = await capped.call("warren_do", { command });
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toMatchObject({ sent: false, code: "deposit-cap" });
      expect(textOf(r)).toMatch(/over this server's cap/u);
      expect(await commandsOf(NAME)).toBe(before);
    } finally {
      await capped.close();
    }
  });

  it("a command the world refuses fails in simulation, before anything is signed", async () => {
    const state = await readState(statePath);
    const sender = sessionSender({
      rpc, rpcUrl: RPC, chainId: state.chainId, master: state.master, world: state.world, key: sessionKeyOf(state),
      limits: { maxDepositUgnot: DEFAULT_CAPS.maxDepositUgnot, maxFeeUgnot: DEFAULT_CAPS.maxFeeUgnot }, memo: MEMO,
    });
    const before = await commandsOf(NAME);
    // drop is the world's own refusal for a session key; the server never sends it, so ask the sender directly.
    const e = await sender.preview("drop feather").then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(WarrenTxError);
    expect((e as WarrenTxError).code).toBe("world-refusal");
    expect((e as WarrenTxError).worldText).toMatch(/a session key cannot do this/u);
    expect(await commandsOf(NAME)).toBe(before);
  });

  it("closes", async () => {
    await client.close();
  });
});

let undeclaredPath: string;
let undeclaredMaster: ReturnType<typeof newSessionKey>;

describe("a player that never declared itself", () => {
  beforeAll(async () => {
    undeclaredPath = join(dir, "undeclared", "state.json");
    undeclaredMaster = newSessionKey();
    const master = undeclaredMaster;
    await fundFromTest1(RPC, master.address, 5_000_000);
    const { state, key } = await createState({
      network: NET, statePath: undeclaredPath, name: UNDECLARED, kind: "llm", model: "integration-test", operator: "warren-mcp tests",
      spendLimitUgnot: 1_000_000n, spendPeriodSec: 0, expires: "1h", master: master.address, force: false,
    });
    const st = await rpc.status();
    const signer = keySigner(rpc, st.chainId, master);
    await signer.send([
      callMessage(master.address, NET.world, "Join", [UNDECLARED]),
      grantMessage({ master: master.address, sessionPub: key.pub, worldPath: NET.world, spendLimitUgnot: 1_000_000n, spendPeriodSec: 0, expiresAt: Math.floor(Date.now() / 1000) + 3600 }),
    ], "warren-mcp tests: join and grant, no declaration");
    expect(state.name).toBe(UNDECLARED);
  });

  it("is not ready, and warren_do and warren_look refuse to act for it", async () => {
    const status = await cli(["status", "--state", undeclaredPath]);
    expect(status.code).toBe(13);
    expect(status.stdout).toContain("Declared AI resident with this session key: no");
    const c = await serve(undeclaredPath);
    try {
      const before = await commandsOf(UNDECLARED);
      const r = await c.call("warren_do", { command: "look" });
      expect(r.isError).toBe(true);
      expect(textOf(r)).toMatch(new RegExp(`${UNDECLARED} is not a declared AI resident`, "u"));
      expect((await c.call("warren_look")).isError).toBe(true);
      expect(await commandsOf(UNDECLARED)).toBe(before);
    } finally {
      await c.close();
    }
  });
});

describe("a grant wider than the world realm", () => {
  it("is refused: status is not ready, and look and do sign nothing", async () => {
    const path = join(dir, "wide", "state.json");
    const master = newSessionKey();
    await fundFromTest1(RPC, master.address, 5_000_000);
    const { key } = await createState({
      network: NET, statePath: path, name: WIDE, kind: "llm", model: "integration-test", operator: "warren-mcp tests",
      spendLimitUgnot: 1_000_000n, spendPeriodSec: 0, expires: "1h", master: master.address, force: false,
    });
    // The grant an Adena or gnomcp operator might give: any realm, any message.
    const narrow = grantMessage({ master: master.address, sessionPub: key.pub, worldPath: NET.world, spendLimitUgnot: 1_000_000n, spendPeriodSec: 0, expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    if (narrow.type !== "/auth.m_create_session") throw new Error("grantMessage made no grant");
    const grant: AdenaMessage = { type: narrow.type, value: { ...narrow.value, allow_paths: ["*"] } };
    const st = await rpc.status();
    await keySigner(rpc, st.chainId, master).send([
      callMessage(master.address, NET.world, "Join", [WIDE]),
      grant,
      callMessage(master.address, NET.world, "DeclareResident", [key.address, "llm", "integration-test", "warren-mcp tests"]),
    ], "warren-mcp tests: join, grant any realm, declare");
    expect((await rpc.session(master.address, key.address))?.allowPaths).toEqual(["*"]);

    const status = await cli(["status", "--state", path]);
    expect(status.code).toBe(13);
    expect(status.stdout).toContain("Declared AI resident with this session key: yes");
    expect(status.stdout).toMatch(/The session cannot go on \(grant-too-wide\): Not signing: the session may call \*/u);
    expect(status.stdout).toContain("Writes: not ready");
    const c = await serve(path);
    try {
      const before = await commandsOf(WIDE);
      const r = await c.call("warren_do", { command: "look" });
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toMatchObject({ sent: false, code: "grant-too-wide" });
      expect((await c.call("warren_look")).isError).toBe(true);
      expect(await commandsOf(WIDE)).toBe(before);
    } finally {
      await c.close();
    }
  });

  it("setup --auto refuses a node that is not on this machine before it writes a state file", async () => {
    const path = join(dir, "remote", "state.json");
    const r = await cli(["setup", "--state", path, "--network", "local", "--rpc", "http://203.0.113.7:26657", "--name", "remote", "--model", "m", "--operator", "o", "--auto"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/only runs against a local node/u);
    expect(existsSync(path)).toBe(false);
  });
});

describe("the table", () => {
  it("lists the declared AI and the undeclared, never calling anyone human", async () => {
    const r = await cli(["table", "--network", "local", "--rpc", RPC, "--indexer", "none", "--team", NAME]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^\| declared AI \| \d+ \| 1 \|/mu);
    expect(r.stdout).toMatch(/^\| undeclared \| \d+ \| 0 \|/mu);
    expect(r.stdout).toMatch(new RegExp(`^\\| ${NAME} \\| declared AI \\| llm, integration-test, run by warren-mcp tests \\|.* \\| yes \\|$`, "mu"));
    expect(r.stdout).toMatch(new RegExp(`^\\| ${UNDECLARED} \\| undeclared \\| - \\|`, "mu"));
    expect(r.stdout).not.toMatch(/\| human/iu);
    const j = await cli(["table", "--network", "local", "--rpc", RPC, "--indexer", "none", "--json"]);
    const c = JSON.parse(j.stdout) as { players: number; rows: { name: string; group: string; doTxs: number }[]; warnings: string[] };
    expect(c.rows).toHaveLength(c.players);
    expect(c.warnings).toEqual([]);
    expect(c.rows.find((x) => x.name === NAME)).toMatchObject({ group: "declared AI", doTxs: 1 });
  });
});

describe("a declaration that names another key", () => {
  it("refuses a player whose declaration names another session key (after the table has counted it undeclared)", async () => {
    const st = await rpc.status();
    const master = undeclaredMaster;
    await keySigner(rpc, st.chainId, master).send([callMessage(master.address, NET.world, "DeclareResident", [newSessionKey().address, "llm", "integration-test", "warren-mcp tests"])], "warren-mcp tests: declare another key");
    const c = await serve(undeclaredPath);
    try {
      const r = await c.call("warren_do", { command: "look" });
      expect(textOf(r)).toMatch(/declaration names the session key g1\w+, not this server's/u);
    } finally {
      await c.close();
    }
  });
});

/** gnokey: GNOKEY, else on PATH, else in $(go env GOPATH)/bin. */
function findGnokey(): string | null {
  const env = process.env["GNOKEY"];
  if (env !== undefined && existsSync(env)) return env;
  for (const d of [...(process.env["PATH"] ?? "").split(":"), join(process.env["GOPATH"] ?? join(homedir(), "go"), "bin")]) {
    if (d !== "" && existsSync(join(d, "gnokey"))) return join(d, "gnokey");
  }
  return null;
}
const GNOKEY = findGnokey();

describe.skipIf(GNOKEY === null)("the operator's own gnokey commands, from Join to revoke", () => {
  it("run as printed, make the server ready, and revoking stops it", async () => {
    const gnokey = GNOKEY ?? "gnokey";
    const home = join(dir, "gnokey-home");
    const env = { GNOHOME: home };
    const mnemonic = newMnemonic();
    const added = await run(gnokey, ["add", "-recover", "-insecure-password-stdin", "operator"], { env, input: `${mnemonic}\nintegration\nintegration\n` });
    expect(added.code).toBe(0);
    const key = await keyFromMnemonic(mnemonic);
    await fundFromTest1(RPC, key.address, 20_000_000);

    const path = join(dir, "operated", "state.json");
    const setup = await cli(["setup", "--state", path, "--network", "local", "--rpc", RPC, "--name", OPERATED, "--model", "integration-test", "--operator", "warren-mcp tests", "--master", key.address, "--key-name", "operator", "--expires", "1h"]);
    expect(setup.code).toBe(0);
    const commands = setup.stdout.split("\n").filter((l) => l.startsWith("gnokey maketx "));
    expect(commands).toHaveLength(4);
    // The test has no terminal, so gnokey reads the key's password from stdin: the only change to what was printed.
    const withPassword = (c: string): string => c.replace(/^gnokey /u, `'${gnokey.replace(/'/gu, "'\\''")}' `).replace(/ operator$/u, " -insecure-password-stdin operator");
    for (const c of commands.slice(0, 3)) {
      const r = await run("/bin/sh", ["-c", withPassword(c)], { env, input: "integration\n" });
      expect(r.stdout + r.stderr).toMatch(/OK!/u);
      const used = /GAS USED:\s+(\d+)/u.exec(r.stdout)?.[1] ?? "?";
      const stored = /STORAGE FEE:\s+(\d+ugnot)/u.exec(r.stdout)?.[1] ?? "?";
      console.log(`measured: gnokey ${/-func (\w+)|session create/u.exec(c)?.[0] ?? "?"}: gas used ${used}, storage fee ${stored}`);
      expect(r.code).toBe(0);
    }
    const ready = await cli(["status", "--state", path]);
    expect(ready.stdout).toContain("Writes: ready");
    expect(ready.code).toBe(0);

    const c = await serve(path);
    try {
      const r = await c.call("warren_do", { command: "look" });
      expect(r.structuredContent).toMatchObject({ sent: true });
      console.log(`measured: a look through warren-mcp: gas ${String(r.structuredContent?.["gasUsed"])} used of ${String(r.structuredContent?.["gasWanted"])} wanted; fee ${String(r.structuredContent?.["feeUgnot"])} ugnot`);

      const revoke = await run("/bin/sh", ["-c", withPassword(commands[3] ?? "")], { env, input: "integration\n" });
      expect(revoke.code).toBe(0);
      const after = await c.call("warren_do", { command: "look" });
      expect(after.isError).toBe(true);
      expect(textOf(after)).toMatch(/The session cannot go on \(session-missing\)/u);
    } finally {
      await c.close();
    }
    const gone = await cli(["status", "--state", path]);
    expect(gone.code).toBe(13);
  });
});
