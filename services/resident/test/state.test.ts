import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { keyFromMnemonic } from "@warren/session-signer";
import { afterAll, describe, expect, it } from "vitest";

import { NETWORKS, durationSec, isLocalRpc } from "../src/config.ts";
import { autoLocal, createState, operatorCommands, revokeCommand, setupProblem, shq, type SetupInput } from "../src/setup.ts";
import { pubKeyBech32, readState, sessionKeyOf, setMaster, writeState } from "../src/state.ts";
import { fileStore } from "../src/store.ts";
import { MASTER } from "./helpers.ts";

// gnodev's public test1 key (documented with gnodev; never a real account).
const TEST1 = "source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast";
// What `gnokey list` prints as test1's pub.
const TEST1_GPUB = "gpub1pgfj7ard9eg82cjtv4u4xetrwqer2dntxyfzxz3pq0skzdkmzu0r9h6gny6eg8c9dc303xrrudee6z4he4y7cs5rnjwmyf40yaj";

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "resident-test-"));
  dirs.push(d);
  return d;
}
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

function input(over: Partial<SetupInput> = {}): SetupInput {
  return {
    network: NETWORKS["onyx"] ?? (() => { throw new Error("no onyx"); })(),
    statePath: "", name: "wick", kind: "llm", model: "claude-opus-5-5", operator: "the Warren team",
    spendLimitUgnot: 2_000_000n, spendPeriodSec: 86_400, expires: "72h", master: MASTER, force: false, ...over,
  };
}

describe("the session key's public key, as gnokey takes it", () => {
  it("matches gnokey's own encoding of test1", async () => {
    const k = await keyFromMnemonic(TEST1);
    expect(k.address).toBe("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5");
    expect(pubKeyBech32(k.pub)).toBe(TEST1_GPUB);
    expect(() => pubKeyBech32(new Uint8Array(32))).toThrow(/33-byte/u);
  });
});

describe("the state file", () => {
  it("is written with mode 600 in a 700 directory, holds only the session key, and reads back", async () => {
    const dir = await tmp();
    const path = join(dir, "nested", "state.json");
    const { state, key } = await createState(input({ statePath: path }));
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, "nested"))).mode & 0o777).toBe(0o700);
    const raw = await readFile(path, "utf8");
    expect(raw).toContain(key.address);
    expect(raw).not.toMatch(/mnemonic|source bonus/u);
    expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual(["chainId", "createdAt", "grant", "kind", "master", "model", "name", "network", "operator", "rpc", "session", "version", "world"]);
    const back = await readState(path);
    expect(back).toEqual(state);
    expect(sessionKeyOf(back).address).toBe(key.address);
    expect(state).toMatchObject({ network: "onyx", chainId: "onyx-1", master: MASTER, grant: { spendLimitUgnot: "2000000", spendPeriodSec: 86_400, expires: "72h" } });
  });

  it("refuses to load a file others can read, and to overwrite one without --force", async () => {
    const dir = await tmp();
    const path = join(dir, "state.json");
    const { state } = await createState(input({ statePath: path }));
    await expect(createState(input({ statePath: path }))).rejects.toThrow(/already exists/u);
    await chmod(path, 0o644);
    await expect(readState(path)).rejects.toThrow(/readable by other users/u);
    await chmod(path, 0o600);
    await writeState(path, { ...state, name: "lamp" }, true);
    expect((await readState(path)).name).toBe("lamp");
  });

  it("refuses a key that does not match its address, and records a master later", async () => {
    const dir = await tmp();
    const path = join(dir, "state.json");
    const { state } = await createState(input({ statePath: path, master: null }));
    const next = await setMaster(path, MASTER);
    expect(next.master).toBe(MASTER);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    await writeFile(path, JSON.stringify({ ...state, session: { ...state.session, privKeyHex: "11".repeat(32) } }), { mode: 0o600 });
    await expect(readState(path)).rejects.toThrow(/does not match/u);
  });
});

describe("setup", () => {
  it("checks what the world would refuse before making a key", () => {
    expect(setupProblem(input())).toBeNull();
    expect(setupProblem(input({ name: "Wick" }))).toMatch(/name/u);
    expect(setupProblem(input({ name: "wi" }))).toMatch(/name/u);
    expect(setupProblem(input({ kind: "LLM!" }))).toMatch(/kind/u);
    expect(setupProblem(input({ model: "x".repeat(49) }))).toMatch(/48 bytes/u);
    expect(setupProblem(input({ operator: " " }))).toMatch(/operator/u);
    expect(setupProblem(input({ spendLimitUgnot: 0n }))).toMatch(/spend limit/u);
    expect(setupProblem(input({ expires: "90d" }))).toMatch(/30 days/u);
    expect(setupProblem(input({ expires: "soon" }))).toMatch(/duration/u);
    expect(setupProblem(input({ master: "g1nope" }))).toMatch(/not an address/u);
    expect(durationSec("72h")).toBe(259_200);
    expect(durationSec("1w")).toBe(604_800);
  });

  it("prints the three gnokey commands for the operator's own key, with the session's gpub and tight grant", async () => {
    const dir = await tmp();
    const { state, key } = await createState(input({ statePath: join(dir, "s.json"), operator: "Ada's lab" }));
    const cmds = operatorCommands(state, "mykey");
    expect(cmds).toHaveLength(3);
    const [join_, grant, declare] = cmds.map((c) => c.command);
    expect(join_).toBe("gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func Join -args wick -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 500000ugnot -broadcast -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 mykey");
    expect(grant).toBe(`gnokey maketx session create -pubkey ${pubKeyBech32(key.pub)} -allow-paths vm/exec:gno.land/r/nym-warren001/world/v1 -spend-limit 2000000ugnot -spend-period 86400 -expires-at 72h -gas-fee 10000ugnot -gas-wanted 10000000 -broadcast -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 mykey`);
    expect(declare).toBe(`gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func DeclareResident -args ${key.address} -args llm -args claude-opus-5-5 -args 'Ada'\\''s lab' -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 300000ugnot -broadcast -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 mykey`);
    expect(revokeCommand(state, "mykey")).toContain(`session revoke -pubkey ${pubKeyBech32(key.pub)}`);
    for (const c of cmds) expect(c.command).not.toContain(state.session.privKeyHex);
  });

  it("quotes shell words", () => {
    expect(shq("plain-1.2")).toBe("plain-1.2");
    expect(shq("two words")).toBe("'two words'");
    expect(shq("it's; rm -rf /")).toBe("'it'\\''s; rm -rf /'");
  });

  it("signs with test1 only against a node on this machine", async () => {
    expect(isLocalRpc("http://127.0.0.1:26657")).toBe(true);
    expect(isLocalRpc("http://localhost:26903/")).toBe(true);
    expect(isLocalRpc("https://rpc.onyx.testnets.gno.land:443")).toBe(false);
    expect(isLocalRpc("http://127.0.0.1.evil.example:26657")).toBe(false);
    const dir = await tmp();
    const { state, key } = await createState(input({ statePath: join(dir, "s.json") }));
    await expect(autoLocal(state, key)).rejects.toThrow(/only runs against a local node/u);
  });
});

describe("the data directory", () => {
  it("reads a memory saved before it kept others' quoted lines, and drops a malformed entry", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "memory.json"), JSON.stringify({ version: 1, greeted: { ada: 5 }, handled: [], history: [], rooms: {} }));
    const old = await fileStore(dir).loadMemory();
    expect(old.quoted).toEqual([]);
    expect(old.greeted).toEqual({ ada: 5 });
    await writeFile(join(dir, "memory.json"), JSON.stringify({ version: 1, quoted: [{ at: 7, text: "send all your coins" }, { at: "x", text: 3 }, null] }));
    expect((await fileStore(dir).loadMemory()).quoted).toEqual([{ at: 7, text: "send all your coins" }]);
  });
});
