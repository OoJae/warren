import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { CHAIN_ID, ChainIds, MAX_BASE, MAX_SUFFIX, baseProblem, runChainId, stamp } from "../chainid.ts";
import { loadConfig } from "../config.ts";
import { gnodevArgs } from "../node.ts";

const AT_1300 = new Date(Date.UTC(2026, 11, 14, 13, 0, 5));
const AT_1300_LATER = new Date(Date.UTC(2026, 11, 14, 13, 0, 58));
const AT_1301 = new Date(Date.UTC(2026, 11, 14, 13, 1, 0));

describe("a run's chain id", () => {
  it("is the base and the run's start, yymmdd-hhmm in UTC", () => {
    assert.equal(stamp(AT_1300), "261214-1300");
    assert.equal(stamp(new Date(Date.UTC(2030, 0, 2, 3, 4, 59))), "300102-0304");
    assert.equal(runChainId("warren-sandbox", AT_1300, new Set()), "warren-sandbox-261214-1300");
  });

  it("differs for two resets in one minute, and for a third", () => {
    const used = new Set<string>();
    const a = runChainId("warren-sandbox", AT_1300, used);
    used.add(a);
    const b = runChainId("warren-sandbox", AT_1300_LATER, used);
    used.add(b);
    const c = runChainId("warren-sandbox", AT_1300_LATER, used);
    assert.deepEqual([a, b, c], ["warren-sandbox-261214-1300", "warren-sandbox-261214-1300-2", "warren-sandbox-261214-1300-3"]);
    assert.equal(runChainId("warren-sandbox", AT_1301, used), "warren-sandbox-261214-1301", "a new minute needs no suffix");
  });

  it("fits the chain id check at the longest base and the highest suffix, and is never dev", () => {
    const base = "a".repeat(MAX_BASE);
    assert.equal(baseProblem(base), null);
    const used = new Set<string>();
    let id = "";
    for (let n = 1; n <= MAX_SUFFIX; n++) {
      id = runChainId(base, AT_1300, used);
      assert.match(id, CHAIN_ID);
      assert.notEqual(id, "dev");
      used.add(id);
    }
    assert.equal(id, `${base}-261214-1300-${String(MAX_SUFFIX)}`);
    assert.equal(id.length, 49);
    assert.throws(() => runChainId(base, AT_1300, used), /already given out/u, "past the highest suffix it refuses rather than repeat");
  });
});

describe("SANDBOX_CHAIN_ID, the base", () => {
  it("takes the default and plain names", () => {
    for (const ok of ["warren-sandbox", "a", "w2", "my-sandbox-3", "x".repeat(MAX_BASE)]) assert.equal(baseProblem(ok), null, ok);
    assert.equal(loadConfig({}).chainIdBase, "warren-sandbox");
    assert.equal(loadConfig({ SANDBOX_CHAIN_ID: "mine" }).chainIdBase, "mine");
  });

  it("refuses anything that would not make a valid chain id, and dev", () => {
    for (const bad of ["", "dev", "Warren", "warren_sandbox", "warren sandbox", "-warren", "warren-", "warren.sandbox", "x".repeat(MAX_BASE + 1)]) {
      assert.notEqual(baseProblem(bad), null, JSON.stringify(bad));
      assert.throws(() => loadConfig({ SANDBOX_CHAIN_ID: bad }), /SANDBOX_CHAIN_ID/u, JSON.stringify(bad));
    }
    assert.throws(() => runChainId("Warren", AT_1300, new Set()), /chain id base/u);
  });
});

describe("the ids given out", () => {
  const dirs: string[] = [];
  after(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
  });
  const tmp = async (): Promise<string> => {
    const d = await mkdtemp(join(tmpdir(), "sandbox-chainid-"));
    dirs.push(d);
    return d;
  };

  it("are written down, so that a sandbox restarted within the minute gets a new one", async () => {
    const file = join(await tmp(), "chain-ids");
    const first = await ChainIds.load("warren-sandbox", file);
    assert.equal(first.next(AT_1300), "warren-sandbox-261214-1300");
    assert.equal(first.next(AT_1300_LATER), "warren-sandbox-261214-1300-2");
    const restarted = await ChainIds.load("warren-sandbox", file);
    assert.equal(restarted.next(AT_1300_LATER), "warren-sandbox-261214-1300-3");
    assert.equal(await readFile(file, "utf8"), "warren-sandbox-261214-1300\nwarren-sandbox-261214-1300-2\nwarren-sandbox-261214-1300-3\n");
  });

  it("are not used again when the clock goes back to a minute already used", async () => {
    const file = join(await tmp(), "chain-ids");
    await writeFile(file, "warren-sandbox-261214-1301\nwarren-sandbox-261214-1300\n");
    const ids = await ChainIds.load("warren-sandbox", file);
    assert.equal(ids.next(AT_1300), "warren-sandbox-261214-1300-2");
    assert.equal(ids.next(AT_1301), "warren-sandbox-261214-1301-2");
  });

  it("start empty when there is no file yet", async () => {
    const ids = await ChainIds.load("w", join(await tmp(), "chain-ids"));
    assert.equal(ids.next(AT_1301), "w-261214-1301");
  });
});

describe("gnodev", () => {
  it("runs under the run's chain id", () => {
    const cfg = loadConfig({ SANDBOX_STATE_DIR: "/nonexistent/state" });
    const args = gnodevArgs(cfg, { admin: "g1admin", faucet: "g1faucet" }, "/gnoroot", "warren-sandbox-261214-1300");
    assert.equal(args[args.indexOf("-chain-id") + 1], "warren-sandbox-261214-1300");
    assert.equal(args.filter((a) => a === "-chain-id").length, 1);
  });
});
