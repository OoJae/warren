// The Model Context Protocol over stdio, the small part of it this server
// needs: JSON-RPC 2.0 messages, one per line, for initialize, ping,
// tools/list and tools/call. Written here rather than taken from an SDK so
// that the server adds no dependency: what it does is all in this file.
// https://modelcontextprotocol.io/specification (stdio transport, tools).

import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

/** Protocol versions this server speaks, newest first. */
export const PROTOCOL_VERSIONS: readonly string[] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

type JsonType = "string" | "boolean" | "integer";

export interface PropSchema {
  readonly type: JsonType;
  readonly description: string;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
}

export interface InputSchema {
  readonly type: "object";
  readonly properties: Readonly<Record<string, PropSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties: false;
}

export interface ToolResult {
  readonly content: readonly { readonly type: "text"; readonly text: string }[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly isError?: boolean;
}

export interface Tool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: InputSchema;
  readonly annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: boolean;
  };
  readonly handler: (args: Readonly<Record<string, unknown>>) => Promise<ToolResult>;
}

export interface ServerSpec {
  readonly name: string;
  readonly version: string;
  readonly instructions: string;
  readonly tools: readonly Tool[];
}

/** A tool result carrying text only, marked as an error: the model reads it, the protocol call succeeded. */
export function toolError(text: string, structured?: Readonly<Record<string, unknown>>): ToolResult {
  return { content: [{ type: "text", text }], isError: true, ...(structured ? { structuredContent: structured } : {}) };
}

/** Why `args` does not fit `schema`, or null. Unknown names, wrong types and out-of-range values are refused, never coerced. */
export function argsProblem(schema: InputSchema, args: unknown): string | null {
  if (args === undefined || args === null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) return "arguments must be an object";
  const a = args as Record<string, unknown>;
  for (const k of Object.keys(a)) {
    if (!Object.hasOwn(schema.properties, k)) return `unknown argument "${k.slice(0, 40)}"`;
  }
  for (const k of schema.required ?? []) {
    if (a[k] === undefined) return `missing argument "${k}"`;
  }
  for (const [k, p] of Object.entries(schema.properties)) {
    const v = a[k];
    if (v === undefined) continue;
    switch (p.type) {
      case "string":
        if (typeof v !== "string") return `"${k}" must be a string`;
        if (p.maxLength !== undefined && v.length > p.maxLength) return `"${k}" is longer than ${p.maxLength} characters`;
        break;
      case "boolean":
        if (typeof v !== "boolean") return `"${k}" must be true or false`;
        break;
      case "integer":
        if (typeof v !== "number" || !Number.isSafeInteger(v)) return `"${k}" must be a whole number`;
        if (p.minimum !== undefined && v < p.minimum) return `"${k}" must be at least ${p.minimum}`;
        if (p.maximum !== undefined && v > p.maximum) return `"${k}" must be at most ${p.maximum}`;
        break;
    }
  }
  return null;
}

type Id = string | number;

interface Request {
  readonly jsonrpc: "2.0";
  readonly id?: Id | null;
  readonly method?: unknown;
  readonly params?: unknown;
}

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

class RpcFailure extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The tools as tools/list lists them (without their handlers). */
export function listed(tools: readonly Tool[]): unknown[] {
  return tools.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations }));
}

/**
 * Answers one JSON-RPC message, or returns null for a notification. Exposed
 * for tests; serveStdio feeds it lines.
 */
export async function handleMessage(spec: ServerSpec, msg: unknown): Promise<unknown> {
  if (!isObj(msg) || msg["jsonrpc"] !== "2.0") {
    return { jsonrpc: "2.0", id: null, error: { code: INVALID_REQUEST, message: "not a JSON-RPC 2.0 message" } };
  }
  const req = msg as unknown as Request;
  const isRequest = req.id !== undefined && req.id !== null;
  if (!isRequest) return null; // notifications (initialized, cancelled) and responses need no answer
  const id = req.id;
  try {
    return { jsonrpc: "2.0", id, result: await dispatch(spec, req.method, req.params) };
  } catch (e) {
    const code = e instanceof RpcFailure ? e.code : INTERNAL_ERROR;
    const message = e instanceof Error ? e.message : String(e);
    return { jsonrpc: "2.0", id, error: { code, message: message.slice(0, 500) } };
  }
}

async function dispatch(spec: ServerSpec, method: unknown, params: unknown): Promise<unknown> {
  const p = isObj(params) ? params : {};
  switch (method) {
    case "initialize": {
      const asked = typeof p["protocolVersion"] === "string" ? p["protocolVersion"] : "";
      const version = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      return {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: spec.name, version: spec.version },
        instructions: spec.instructions,
      };
    }
    case "ping":
      return {};
    case "tools/list":
      return { tools: listed(spec.tools) };
    case "tools/call": {
      const name = p["name"];
      const tool = spec.tools.find((t) => t.name === name);
      if (tool === undefined) throw new RpcFailure(INVALID_PARAMS, `unknown tool ${JSON.stringify(name).slice(0, 60)}`);
      const args = p["arguments"] ?? {};
      const problem = argsProblem(tool.inputSchema, args);
      if (problem !== null) return toolError(`${tool.name}: ${problem}`);
      try {
        return await tool.handler(args as Record<string, unknown>);
      } catch (e) {
        return toolError(`${tool.name} failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 1000));
      }
    }
    default:
      throw new RpcFailure(METHOD_NOT_FOUND, `method ${JSON.stringify(method).slice(0, 60)} is not supported`);
  }
}

/**
 * Serves `spec` on a stdio pair until the input closes. Messages are
 * answered as they finish; a tool that must not run twice at once (a
 * transaction) keeps its own lock. Nothing but protocol messages is written
 * to `output`: logs go to `log` (stderr).
 */
export async function serveStdio(spec: ServerSpec, input: Readable, output: Writable, log: (s: string) => void = () => undefined): Promise<void> {
  const rl = createInterface({ input, crlfDelay: Infinity });
  const pending = new Set<Promise<void>>();
  const send = (m: unknown): void => {
    output.write(`${JSON.stringify(m)}\n`);
  };
  for await (const line of rl) {
    if (line.trim() === "") continue;
    let msg: unknown;
    try {
      msg = JSON.parse(line) as unknown;
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: PARSE_ERROR, message: "parse error" } });
      continue;
    }
    const batch = Array.isArray(msg) ? msg : [msg];
    const job = (async () => {
      const answers = (await Promise.all(batch.map((m) => handleMessage(spec, m)))).filter((a) => a !== null);
      if (answers.length === 0) return;
      send(Array.isArray(msg) ? answers : answers[0]);
    })().catch((e: unknown) => {
      log(`mcp: ${e instanceof Error ? e.message : String(e)}`);
    });
    pending.add(job);
    void job.finally(() => pending.delete(job));
  }
  await Promise.all(pending);
}
