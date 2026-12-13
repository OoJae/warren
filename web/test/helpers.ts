// Shared test helpers: captured fixtures (from a seeded local gnodev) and a
// fake JSON-RPC endpoint that answers vm/qeval_json the way the node does.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeRoom } from "../src/world/decode.ts";
import type { Room } from "../src/world/types.ts";

const dir = join(import.meta.dirname, "fixtures");

export function fixture(name: string): string {
  return readFileSync(join(dir, name), "utf8");
}

export function fixtureJSON(name: string): unknown {
  return JSON.parse(fixture(name)) as unknown;
}

export function room(slug: string): Room {
  return decodeRoom(fixtureJSON(`room-${slug}.json`));
}

/** A Room with overrides, from the commons fixture. */
export function roomWith(patch: Partial<Room>): Room {
  return { ...room("commons"), ...patch };
}

export const WORLD = "gno.land/r/nym-warren001/world/v1";

/** The body of a qeval_json answer whose result is the Go string `value`. */
export function qevalBody(value: string, height = 42): unknown {
  const data = JSON.stringify({ results: [{ T: { "@type": "/gno.PrimitiveType", value: "16" }, V: { "@type": "/gno.StringValue", value } }] });
  return {
    jsonrpc: "2.0", id: 1,
    result: { response: { ResponseBase: { Error: null, Data: Buffer.from(data).toString("base64"), Events: null, Log: "", Info: "" }, Key: null, Value: null, Proof: null, Height: String(height) } },
  };
}

export function errorBody(type: string, log: string): unknown {
  return {
    jsonrpc: "2.0", id: 1,
    result: { response: { ResponseBase: { Error: { "@type": type, value: "x" }, Data: null, Events: null, Log: log, Info: "" }, Height: "0" } },
  };
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A fetch that answers each qeval expression (`<world>.<expr>`) from a table, and records what was asked. */
export function fakeFetch(answers: Record<string, string>): { fetch: typeof fetch; asked: string[] } {
  const asked: string[] = [];
  const f = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof init?.body === "string" ? init.body : "{}";
    const body = JSON.parse(raw) as { params: { path: string; data: string } };
    const expr = Buffer.from(body.params.data, "base64").toString("utf8");
    asked.push(expr);
    const key = expr.startsWith(`${WORLD}.`) ? expr.slice(WORLD.length + 1) : expr;
    const v = Object.hasOwn(answers, key) ? answers[key] : undefined;
    return Promise.resolve(v === undefined ? json(errorBody("/vm.InvalidExprError", `no answer for ${key}`)) : json(qevalBody(v)));
  };
  return { fetch: f, asked };
}
