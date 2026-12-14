// A small MCP client over stdio for the tests: it starts a server process,
// says initialize and initialized, and calls tools. It speaks to this
// repository's server and to any other stdio MCP server (the agent run in
// AGENTS.md was driven through gnomcp with it).

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

export interface ToolCallResult {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
  readonly structuredContent?: Record<string, unknown>;
  readonly isError?: boolean;
}

export interface McpClient {
  readonly initialize: Record<string, unknown>;
  request(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  call(name: string, args?: Record<string, unknown>): Promise<ToolCallResult>;
  /** All text content of a tool result, joined. */
  textOf(r: ToolCallResult): string;
  readonly stderr: () => string;
  close(): Promise<void>;
}

export async function connect(cmd: string, args: readonly string[], opts: { env?: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number } = {}): Promise<McpClient> {
  const child: ChildProcessWithoutNullStreams = spawn(cmd, [...args], { env: opts.env ?? process.env, cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"] });
  let errText = "";
  child.stderr.on("data", (d: Buffer) => {
    errText += d.toString();
  });
  const waiting = new Map<number, { ok: (v: Record<string, unknown>) => void; fail: (e: Error) => void }>();
  let nextId = 1;
  const rl = createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    let m: { id?: number; result?: Record<string, unknown>; error?: { message?: string } };
    try {
      m = JSON.parse(line) as typeof m;
    } catch {
      return;
    }
    if (typeof m.id !== "number") return;
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.fail(new Error(`rpc error: ${m.error.message ?? JSON.stringify(m.error)}`));
    else w.ok(m.result ?? {});
  });
  child.on("exit", () => {
    for (const w of waiting.values()) w.fail(new Error(`server exited: ${errText.slice(-500)}`));
    waiting.clear();
  });
  const timeoutMs = opts.timeoutMs ?? 120_000;

  function request(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = nextId++;
    return new Promise((ok, fail) => {
      const t = setTimeout(() => {
        waiting.delete(id);
        fail(new Error(`${method}: no answer in ${String(timeoutMs)} ms`));
      }, timeoutMs);
      waiting.set(id, {
        ok: (v) => {
          clearTimeout(t);
          ok(v);
        },
        fail: (e) => {
          clearTimeout(t);
          fail(e);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  const init = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "warren-test-client", version: "0.1.0" } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

  return {
    initialize: init,
    request,
    async call(name, args = {}) {
      return (await request("tools/call", { name, arguments: args })) as unknown as ToolCallResult;
    },
    textOf(r) {
      return r.content.map((c) => c.text ?? "").join("\n");
    },
    stderr: () => errText,
    async close() {
      child.stdin.end();
      if (child.exitCode !== null || child.signalCode !== null) return;
      await new Promise<void>((ok) => {
        const t = setTimeout(() => {
          child.kill("SIGTERM");
          ok();
        }, 3000);
        child.on("exit", () => {
          clearTimeout(t);
          ok();
        });
      });
    },
  };
}
