import { PassThrough } from "node:stream";

import { describe, expect, it } from "vitest";

import { PROTOCOL_VERSIONS, argsProblem, handleMessage, serveStdio, type InputSchema, type ServerSpec } from "../src/mcp.ts";

const schema: InputSchema = {
  type: "object",
  properties: {
    room: { type: "string", description: "a slug", maxLength: 8 },
    page: { type: "integer", description: "a page", minimum: 1, maximum: 3 },
    dry_run: { type: "boolean", description: "simulate" },
  },
  required: ["room"],
  additionalProperties: false,
};

const spec: ServerSpec = {
  name: "test-server",
  version: "9.9.9",
  instructions: "be careful",
  tools: [
    {
      name: "echo",
      title: "Echo",
      description: "says back the room",
      inputSchema: schema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      handler: (a) => Promise.resolve({ content: [{ type: "text", text: `room ${String(a["room"])}` }], structuredContent: { room: a["room"] } }),
    },
    {
      name: "boom",
      title: "Boom",
      description: "throws",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      handler: () => Promise.reject(new Error("the node is down")),
    },
  ],
};

describe("argsProblem", () => {
  it("accepts what fits", () => {
    expect(argsProblem(schema, { room: "commons" })).toBeNull();
    expect(argsProblem(schema, { room: "commons", page: 2, dry_run: true })).toBeNull();
  });
  it("refuses unknown names, wrong types and out-of-range values, never coercing", () => {
    expect(argsProblem(schema, {})).toMatch(/missing argument "room"/u);
    expect(argsProblem(schema, { room: "x", extra: 1 })).toMatch(/unknown argument "extra"/u);
    expect(argsProblem(schema, { room: 5 })).toMatch(/must be a string/u);
    expect(argsProblem(schema, { room: "a-very-long-slug" })).toMatch(/longer than 8/u);
    expect(argsProblem(schema, { room: "x", page: "2" })).toMatch(/whole number/u);
    expect(argsProblem(schema, { room: "x", page: 1.5 })).toMatch(/whole number/u);
    expect(argsProblem(schema, { room: "x", page: 0 })).toMatch(/at least 1/u);
    expect(argsProblem(schema, { room: "x", page: 4 })).toMatch(/at most 3/u);
    expect(argsProblem(schema, { room: "x", dry_run: "yes" })).toMatch(/true or false/u);
    expect(argsProblem(schema, [])).toMatch(/must be an object/u);
    expect(argsProblem(schema, "room")).toMatch(/must be an object/u);
  });
  it("does not take a property from the prototype for a known name", () => {
    expect(argsProblem(schema, JSON.parse('{"room":"x","__proto__":{"page":9}}') as unknown)).toMatch(/unknown argument "__proto__"/u);
  });
});

describe("handleMessage", () => {
  it("answers initialize with the version asked for when it speaks it, else its newest", async () => {
    const a = (await handleMessage(spec, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })) as Record<string, Record<string, unknown>>;
    expect(a["result"]?.["protocolVersion"]).toBe("2025-06-18");
    expect(a["result"]?.["serverInfo"]).toEqual({ name: "test-server", version: "9.9.9" });
    expect(a["result"]?.["instructions"]).toBe("be careful");
    expect(a["result"]?.["capabilities"]).toEqual({ tools: { listChanged: false } });
    const b = (await handleMessage(spec, { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } })) as Record<string, Record<string, unknown>>;
    expect(b["result"]?.["protocolVersion"]).toBe(PROTOCOL_VERSIONS[0]);
  });

  it("lists tools without their handlers", async () => {
    const a = (await handleMessage(spec, { jsonrpc: "2.0", id: "x", method: "tools/list" })) as { id: string; result: { tools: Record<string, unknown>[] } };
    expect(a.id).toBe("x");
    expect(a.result.tools.map((t) => t["name"])).toEqual(["echo", "boom"]);
    expect(a.result.tools[0]).not.toHaveProperty("handler");
    expect(a.result.tools[0]?.["annotations"]).toMatchObject({ readOnlyHint: true });
  });

  it("calls a tool, and turns bad arguments and a throwing handler into tool errors", async () => {
    const ok = (await handleMessage(spec, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo", arguments: { room: "lab" } } })) as { result: Record<string, unknown> };
    expect(ok.result).toEqual({ content: [{ type: "text", text: "room lab" }], structuredContent: { room: "lab" } });
    const bad = (await handleMessage(spec, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "echo", arguments: { room: 1 } } })) as { result: Record<string, unknown> };
    expect(bad.result["isError"]).toBe(true);
    const boom = (await handleMessage(spec, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "boom" } })) as { result: { isError: boolean; content: { text: string }[] } };
    expect(boom.result.isError).toBe(true);
    expect(boom.result.content[0]?.text).toBe("boom failed: the node is down");
  });

  it("answers protocol errors with JSON-RPC codes", async () => {
    expect(await handleMessage(spec, { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope" } })).toMatchObject({ id: 6, error: { code: -32602 } });
    expect(await handleMessage(spec, { jsonrpc: "2.0", id: 7, method: "resources/list" })).toMatchObject({ id: 7, error: { code: -32601 } });
    expect(await handleMessage(spec, { jsonrpc: "1.0", id: 8, method: "ping" })).toMatchObject({ id: null, error: { code: -32600 } });
    expect(await handleMessage(spec, "ping")).toMatchObject({ error: { code: -32600 } });
  });

  it("answers ping and stays silent for notifications", async () => {
    expect(await handleMessage(spec, { jsonrpc: "2.0", id: 9, method: "ping" })).toEqual({ jsonrpc: "2.0", id: 9, result: {} });
    expect(await handleMessage(spec, { jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(await handleMessage(spec, { jsonrpc: "2.0", method: "tools/call", params: { name: "echo", arguments: { room: "x" } } })).toBeNull();
  });
});

describe("serveStdio", () => {
  it("answers line by line, batches as batches, and a bad line with a parse error", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const lines: unknown[] = [];
    output.on("data", (d: Buffer) => {
      for (const l of d.toString().split("\n")) if (l !== "") lines.push(JSON.parse(l));
    });
    const done = serveStdio(spec, input, output);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    input.write("{not json\n");
    input.write("\n");
    input.write(`${JSON.stringify([{ jsonrpc: "2.0", id: 2, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }])}\n`);
    input.end();
    await done;
    expect(lines).toContainEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(lines).toContainEqual({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    expect(lines).toContainEqual([{ jsonrpc: "2.0", id: 2, result: {} }]);
    expect(lines).toHaveLength(3);
  });
});
