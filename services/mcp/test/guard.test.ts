import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_CAPS, capsFromEnv, durationSec, isLocalRpc, network, type Caps } from "../src/config.ts";
import { guard } from "../src/guard.ts";

describe("caps", () => {
  it("default to 0.3 GNOT of deposit and 0.05 GNOT of fee a command", () => {
    expect(capsFromEnv({})).toEqual(DEFAULT_CAPS);
    expect(DEFAULT_CAPS.maxDepositUgnot).toBe(300_000n);
    expect(DEFAULT_CAPS.maxFeeUgnot).toBe(50_000n);
  });
  it("can be lowered from the environment, never raised past the web client's ceilings", () => {
    const c = capsFromEnv({ WARREN_MCP_MAX_DEPOSIT_UGNOT: "1000", WARREN_MCP_MIN_INTERVAL_S: "0", WARREN_MCP_DAILY_COMMANDS: "3" });
    expect(c.maxDepositUgnot).toBe(1000n);
    expect(c.minIntervalSec).toBe(0);
    expect(c.dailyCommands).toBe(3);
    expect(capsFromEnv({ WARREN_MCP_MAX_DEPOSIT_UGNOT: "500000" }).maxDepositUgnot).toBe(500_000n);
    expect(() => capsFromEnv({ WARREN_MCP_MAX_DEPOSIT_UGNOT: "500001" })).toThrow(/between 1 and 500000/u);
    expect(() => capsFromEnv({ WARREN_MCP_MAX_FEE_UGNOT: "250001" })).toThrow(/between 1 and 250000/u);
    expect(() => capsFromEnv({ WARREN_MCP_MAX_DEPOSIT_UGNOT: "0" })).toThrow();
    expect(() => capsFromEnv({ WARREN_MCP_MAX_DEPOSIT_UGNOT: "1e6" })).toThrow(/whole number/u);
    expect(() => capsFromEnv({ WARREN_MCP_DAILY_COMMANDS: "-1" })).toThrow(/whole number/u);
  });
  it("reads durations as gnokey does, and knows a local node", () => {
    expect(durationSec("24h")).toBe(86_400);
    expect(durationSec("90m")).toBe(5400);
    expect(durationSec("1w")).toBe(604_800);
    expect(() => durationSec("1y")).toThrow(RangeError);
    expect(isLocalRpc("http://127.0.0.1:26657")).toBe(true);
    expect(isLocalRpc("http://localhost:34857/")).toBe(true);
    expect(isLocalRpc("https://rpc.onyx.testnets.gno.land:443")).toBe(false);
    expect(isLocalRpc("http://127.0.0.1.example.com:26657")).toBe(false);
  });
  it("knows the three networks", () => {
    expect(network("mainnet").chainId).toBe("gnoland-1");
    expect(network("onyx").chainId).toBe("onyx-1");
    expect(network("local", { rpc: "http://127.0.0.1:34857", indexer: "none" })).toMatchObject({ rpc: "http://127.0.0.1:34857", indexer: null, chainId: "dev" });
    expect(() => network("betanet")).toThrow(/unknown network/u);
  });
});

describe("guard", () => {
  let dir: string;
  let t: number;
  const now = (): number => t;
  const caps: Caps = { ...DEFAULT_CAPS, dailyCommands: 3, dailySpendUgnot: 100_000n, minIntervalSec: 4, speechIntervalSec: 20, maxFailures: 2 };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "warren-mcp-guard-"));
    t = Date.UTC(2026, 11, 14, 9, 0, 0);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("spaces commands and says apart", async () => {
    const g = guard(caps, dir, now);
    expect(await g.check(false)).toBeNull();
    await g.sent(true, 10n);
    t += 1000;
    expect(await g.check(false)).toMatch(/wait 3 s between commands/u);
    t += 3000;
    expect(await g.check(false)).toBeNull();
    expect(await g.check(true)).toMatch(/wait 16 s between says/u);
    t += 16_000;
    expect(await g.check(true)).toBeNull();
  });

  it("stops at the day's command and spend caps, and starts again the next UTC day", async () => {
    const g = guard({ ...caps, minIntervalSec: 0 }, dir, now);
    for (let i = 0; i < 3; i++) await g.sent(false, 1n);
    expect(await g.check(false)).toMatch(/3 commands are used up/u);
    t = Date.UTC(2026, 11, 15, 0, 0, 1);
    expect(await g.check(false)).toBeNull();
    await g.sent(false, 100_000n);
    expect(await g.check(false)).toMatch(/spending cap/u);
  });

  it("stops after failures in a row, and keeps its counters across a restart, in a file only its owner reads", async () => {
    const g = guard({ ...caps, minIntervalSec: 0 }, dir, now);
    await g.failed();
    await g.failed();
    expect(await g.check(false)).toMatch(/2 commands in a row were refused/u);
    const again = guard({ ...caps, minIntervalSec: 0 }, dir, now);
    expect(await again.check(false)).toMatch(/refused/u);
    expect((await stat(join(dir, "counters.json"))).mode & 0o777).toBe(0o600);
    await again.journal({ command: "look", refused: "policy" });
    const line = JSON.parse((await readFile(join(dir, "journal.jsonl"), "utf8")).trim()) as Record<string, unknown>;
    expect(line).toEqual({ at: "2026-12-14T09:00:00.000Z", command: "look", refused: "policy" });
    expect((await stat(join(dir, "journal.jsonl"))).mode & 0o777).toBe(0o600);
  });

  it("counts the next command's cost against the day's spend, and a failed command's fee", async () => {
    const g = guard({ ...caps, minIntervalSec: 0, maxFailures: 5 }, null, now);
    await g.sent(false, 60_000n);
    expect(await g.affords(40_000n)).toBeNull();
    expect(await g.affords(40_001n)).toMatch(/would cost 40001 ugnot; with the 60000 ugnot spent today that passes the day's cap of 100000 ugnot \(0\.1 GNOT\)/u);
    await g.failed(30_000n);
    expect((await g.counters()).spentUgnot).toBe("90000");
    expect(await g.affords(10_001n)).not.toBeNull();
  });

  it("keeps the failure stop past the change of day until the operator resets it", async () => {
    const g = guard({ ...caps, minIntervalSec: 0 }, dir, now);
    await g.failed();
    await g.failed();
    const msg = await g.check(false);
    expect(msg).toMatch(/a restart does not clear this: its operator reads data\/journal\.jsonl, then runs `warren-mcp reset-failures --state <state file>`$/u);
    t = Date.UTC(2026, 11, 15, 0, 0, 1);
    expect(await guard({ ...caps, minIntervalSec: 0 }, dir, now).check(false)).toBe(msg);
    await guard({ ...caps, minIntervalSec: 0 }, dir, now).resetFailures();
    expect(await guard({ ...caps, minIntervalSec: 0 }, dir, now).check(false)).toBeNull();
  });

  it("a success clears the failure count", async () => {
    const g = guard({ ...caps, minIntervalSec: 0 }, null, now);
    await g.failed();
    await g.sent(false, 0n);
    await g.failed();
    expect(await g.check(false)).toBeNull();
    expect((await g.counters()).failures).toBe(1);
  });
});
