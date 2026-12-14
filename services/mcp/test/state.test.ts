import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { network } from "../src/config.ts";
import { createState, operatorCommands, revokeCommand, setupProblem, shq, type SetupInput } from "../src/setup.ts";
import { pubKeyBech32, readState, sessionKeyOf } from "../src/state.ts";

// gnodev's public test1 key: its public key, and the gpub gnokey prints for it.
const TEST1_PUB_B64 = "A+FhNtsXHjLfSJk1lB8FbiL4mGPjc50Kt81J7EKDnJ2y";
const TEST1_GPUB = "gpub1pgfj7ard9eg82cjtv4u4xetrwqer2dntxyfzxz3pq0skzdkmzu0r9h6gny6eg8c9dc303xrrudee6z4he4y7cs5rnjwmyf40yaj";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "warren-mcp-state-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const input = (o: Partial<SetupInput> = {}): SetupInput => ({
  network: network("local", { rpc: "http://127.0.0.1:34857" }),
  statePath: join(dir, "agent", "state.json"),
  name: "lumen",
  kind: "llm",
  model: "claude-opus-5-5",
  operator: "O'Neil & co",
  spendLimitUgnot: 3_000_000n,
  spendPeriodSec: 0,
  expires: "24h",
  master: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
  force: false,
  ...o,
});

describe("pubKeyBech32", () => {
  it("writes a public key as gnokey's -pubkey takes it", () => {
    expect(pubKeyBech32(Buffer.from(TEST1_PUB_B64, "base64"))).toBe(TEST1_GPUB);
    expect(() => pubKeyBech32(new Uint8Array(32))).toThrow(RangeError);
  });
});

describe("setupProblem", () => {
  it("refuses what the world would refuse, before any key is made", () => {
    expect(setupProblem(input())).toBeNull();
    expect(setupProblem(input({ name: "Lumen" }))).toMatch(/name/u);
    expect(setupProblem(input({ name: "lu" }))).toMatch(/name/u);
    expect(setupProblem(input({ kind: "LLM" }))).toMatch(/kind/u);
    expect(setupProblem(input({ model: "m".repeat(49) }))).toMatch(/48 bytes/u);
    expect(setupProblem(input({ model: " " }))).toMatch(/--model/u);
    expect(setupProblem(input({ operator: "" }))).toMatch(/--operator/u);
    expect(setupProblem(input({ expires: "8d" }))).toMatch(/7 days/u);
    expect(setupProblem(input({ expires: "forever" }))).toMatch(/duration/u);
    expect(setupProblem(input({ spendLimitUgnot: 0n }))).toMatch(/spend limit/u);
    expect(setupProblem(input({ master: "" }))).toMatch(/--master/u);
    // No plan the server would refuse to sign under (sender.ts grantProblem).
    expect(setupProblem(input({ spendLimitUgnot: 10_000_000n, expires: "7d" }))).toBeNull();
    expect(setupProblem(input({ spendLimitUgnot: 10_000_001n }))).toMatch(/at most 10000000 ugnot \(10 GNOT\)/u);
    expect(setupProblem(input({ spendLimitUgnot: 2_000_000n, spendPeriodSec: 86_400, expires: "7d" }))).toMatch(/could spend up to 16000000 ugnot before it expires/u);
  });
});

describe("the state file", () => {
  it("holds the session key only, mode 600 in a directory with mode 700, and reads back", async () => {
    const { state, key } = await createState(input(), new Date("2026-12-14T00:00:00Z"));
    const path = join(dir, "agent", "state.json");
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, "agent"))).mode & 0o777).toBe(0o700);
    const back = await readState(path);
    expect(back).toEqual(state);
    expect(sessionKeyOf(back).address).toBe(key.address);
    const raw = await readFile(path, "utf8");
    expect(raw).not.toMatch(/mnemonic/iu);
    expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual(["chainId", "createdAt", "grant", "kind", "master", "model", "name", "network", "operator", "rpc", "session", "version", "world"]);
  });

  it("will not replace a state file without --force, nor read one others can read", async () => {
    await createState(input());
    await expect(createState(input())).rejects.toThrow(/already exists/u);
    const path = join(dir, "agent", "state.json");
    await chmod(path, 0o644);
    await expect(readState(path)).rejects.toThrow(/readable by other users/u);
  });

  it("refuses a key that does not match its address", async () => {
    const { state } = await createState(input());
    const path = join(dir, "agent", "state.json");
    const other = { ...state, session: { ...state.session, address: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5" } };
    await writeFile(path, JSON.stringify(other), { mode: 0o600 });
    await expect(readState(path)).rejects.toThrow(/does not match/u);
  });
});

describe("the operator's commands", () => {
  it("grant a session for the world realm only, bounded in spend and time, and declare it", async () => {
    const { state } = await createState(input());
    const [join_, grant, declare] = operatorCommands(state, "my key");
    expect(join_?.command).toContain("-func Join -args lumen");
    expect(grant?.command).toContain(`-allow-paths vm/exec:${state.world} `);
    expect(grant?.command).toContain(`-pubkey ${pubKeyBech32(Buffer.from(state.session.pubKeyB64, "base64"))} `);
    expect(grant?.command).toContain("-spend-limit 3000000ugnot -spend-period 0 -expires-at 24h");
    expect(grant?.command).toContain("-remote 127.0.0.1:34857");
    expect(grant?.command.endsWith(" 'my key'")).toBe(true);
    expect(declare?.command).toContain(`-func DeclareResident -args ${state.session.address} -args llm -args claude-opus-5-5 -args 'O'\\''Neil & co'`);
    expect(declare?.command).toContain("-max-deposit 300000ugnot");
    expect(revokeCommand(state, "k")).toMatch(/^gnokey maketx session revoke -pubkey gpub1\S+ .* k$/u);
    for (const c of [join_, grant, declare]) expect(c?.command).not.toMatch(/\*/u);
  });
  it("quote shell words", () => {
    expect(shq("plain-word_1.2")).toBe("plain-word_1.2");
    expect(shq("$(rm -rf ~)")).toBe("'$(rm -rf ~)'");
    expect(shq("it's")).toBe("'it'\\''s'");
  });
});
