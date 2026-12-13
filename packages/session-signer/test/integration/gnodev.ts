// Global setup of the integration suite: a throwaway gnodev with the world
// realm deployed, local only. Stopped (and its home removed) on teardown.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    rpcUrl: string;
  }
}

const RPC_LISTEN = "127.0.0.1:29657";
const WEB_LISTEN = "127.0.0.1:9688";
const WORLD = "gno.land/r/nym-warren001/world/v1";

async function rpc(url: string, method: string, params: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(2_000),
    });
    return res.ok ? (await res.json() as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Ready when the node answers and the world's WorldJSON evaluates. */
async function ready(url: string): Promise<boolean> {
  const data = Buffer.from(`${WORLD}.WorldJSON()`).toString("base64");
  const body = await rpc(url, "abci_query", { path: "vm/qeval", data });
  const base = (body?.["result"] as { response?: { ResponseBase?: { Error?: unknown; Data?: unknown } } } | undefined)?.response?.ResponseBase;
  return base !== undefined && base.Error === null && typeof base.Data === "string";
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.pid === undefined) return;
  const exited = new Promise<void>((resolve) => { child.once("exit", () => { resolve(); }); });
  try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
  const timer = setTimeout(() => { try { process.kill(-(child.pid ?? 0), "SIGKILL"); } catch { /* gone */ } }, 10_000);
  await exited;
  clearTimeout(timer);
}

export default async function setup(project: TestProject): Promise<(() => Promise<void>) | undefined> {
  const given = process.env["WARREN_RPC"];
  if (given) {
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/u.test(given)) throw new Error("WARREN_RPC must be a local node");
    project.provide("rpcUrl", given);
    return undefined;
  }
  const url = `http://${RPC_LISTEN}`;
  if (await rpc(url, "status", {})) throw new Error(`something is already listening on ${RPC_LISTEN}; stop it or set WARREN_RPC`);

  const repo = fileURLToPath(new URL("../../../../", import.meta.url));
  const gnodev = process.env["GNODEV"] ?? join(execFileSync("go", ["env", "GOPATH"]).toString().trim(), "bin", "gnodev");
  const home = mkdtempSync(join(process.env["WARREN_GNODEV_TMP"] ?? tmpdir(), "warren-gnodev-"));
  const child = spawn(gnodev, [
    "local", "-C", join(repo, "gno"), "-no-watch", "-empty-blocks",
    "-node-rpc-listener", RPC_LISTEN, "-web-listener", WEB_LISTEN, "-home", home,
    join(repo, "gno", "r", "nym-warren001", "world", "v1"),
  ], { stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  const keep = (b: Buffer): void => { log = (log + b.toString()).slice(-4000); };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);

  const teardown = async (): Promise<void> => {
    await stop(child);
    rmSync(home, { recursive: true, force: true });
  };
  const deadline = Date.now() + 180_000;
  while (!(await ready(url))) {
    if (child.exitCode !== null || Date.now() > deadline) {
      await teardown();
      throw new Error(`gnodev did not come up:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  project.provide("rpcUrl", url);
  return teardown;
}
