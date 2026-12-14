import { mkdtemp } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newMnemonic, newSessionKey, toBase64 } from "@warren/session-signer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultConfig, Pool } from "../src/pool.ts";
import { clientAddress, dispenser } from "../src/server.ts";
import { sponsorFromWords } from "../src/sponsor.ts";
import { fileStore } from "../src/store.ts";
import { FakeChain } from "./fake.ts";

describe("the dispenser's HTTP API", () => {
  const logs: string[] = [];
  let reads = 0;
  let base = "";
  let close: () => void = () => undefined;

  beforeAll(async () => {
    const chain = new FakeChain();
    const sponsor = await sponsorFromWords(newMnemonic());
    chain.balances.set(sponsor.treasury.address, 20_000_000n);
    const balance = chain.balance.bind(chain);
    chain.balance = (a: string) => { reads++; return balance(a); };
    const store = fileStore(join(await mkdtemp(join(tmpdir(), "guestpass-http-")), "state.json"));
    const pool = await Pool.open(chain, sponsor, store, { ...defaultConfig("full"), size: 3, floorUgnot: 1_000_000n, maxWatchLag: 0 });
    const server = dispenser(pool, { allowOrigin: "https://warren.example", trustHeader: "x-client", salt: "s" }, (l) => { logs.push(l); });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    close = () => { server.close(); };
  });
  afterAll(() => { close(); });

  const post = (path: string, body: string, client: string, type = "application/json"): Promise<Response> =>
    fetch(`${base}${path}`, { method: "POST", headers: { "content-type": type, "x-client": client }, body });

  it("lends a pass for a public key and keeps no secret in its logs", async () => {
    const k = newSessionKey();
    const r = await post("/v1/pass", JSON.stringify({ pub: toBase64(k.pub) }), "203.0.113.7");
    expect(r.status).toBe(201);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://warren.example");
    const body = (await r.json()) as { pass: { session: string; id: string }; returnToken: string };
    expect(body.pass.session).toBe(k.address);
    const again = await post("/v1/pass", JSON.stringify({ pub: toBase64(newSessionKey().pub) }), "203.0.113.7");
    expect(again.status).toBe(429);
    expect(again.headers.get("retry-after")).not.toBeNull();
    const other = await post("/v1/pass", JSON.stringify({ pub: toBase64(newSessionKey().pub) }), "198.51.100.1");
    expect(other.status).toBe(201);
    const ret = await post("/v1/return", JSON.stringify({ id: body.pass.id, token: body.returnToken }), "203.0.113.7");
    expect(ret.status).toBe(200);
    const all = logs.join("\n");
    expect(all).not.toContain(body.returnToken);
    expect(all).not.toContain(toBase64(k.pub));
    expect(all).not.toContain("203.0.113.7");
  });

  it("answers malformed requests with a reason", async () => {
    expect((await post("/v1/pass", "{", "a")).status).toBe(400);
    expect((await post("/v1/pass", JSON.stringify({ pub: "short" }), "b")).status).toBe(400);
    expect((await post("/v1/pass", "pub=x", "c", "text/plain")).status).toBe(415);
    expect((await post("/v1/pass", JSON.stringify({ pub: "x".repeat(5000) }), "d")).status).toBe(413);
    expect((await fetch(`${base}/v1/nothing`)).status).toBe(404);
    const pre = await fetch(`${base}/v1/pass`, { method: "OPTIONS" });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-methods")).toContain("POST");
  });

  it("gives one pass to one client that sends several requests at once", async () => {
    const all = await Promise.all(Array.from({ length: 4 }, async () => {
      const r = await post("/v1/pass", JSON.stringify({ pub: toBase64(newSessionKey().pub) }), "192.0.2.44");
      return { status: r.status, error: ((await r.json()) as { error?: string }).error ?? "" };
    }));
    expect(all.map((a) => a.status).sort()).toEqual([201, 429, 429, 429]);
    expect(all.filter((a) => a.error === "has-pass")).toHaveLength(3);
  });

  it("reports public numbers and the pool list, without client ids", async () => {
    const st = (await (await fetch(`${base}/v1/status`)).json()) as Record<string, unknown>;
    expect(Object.keys(st)).toEqual(expect.arrayContaining(["floatUgnot", "burn", "passes", "belowFloor", "capUgnot", "watch"]));
    expect(JSON.stringify(st)).not.toMatch(/client|salt/u);
    const list = (await (await fetch(`${base}/v1/pool`)).json()) as { accounts: string[] };
    expect(list.accounts).toHaveLength(3);
  });

  it("reuses one status report for ten seconds, so the public route cannot flood the RPC", async () => {
    const first = await (await fetch(`${base}/v1/status`)).text();
    const before = reads;
    const again = await Promise.all(Array.from({ length: 20 }, async () => (await fetch(`${base}/v1/status`)).text()));
    expect(reads).toBe(before);
    for (const a of again) expect(a).toBe(first);
  });
});

describe("clientAddress", () => {
  const req = (headers: Record<string, string | string[]>): IncomingMessage => ({ headers, socket: { remoteAddress: "10.0.0.9" } }) as unknown as IncomingMessage;

  it("takes the last entry of a list, the one the nearest proxy wrote, so a client cannot pose as many", () => {
    expect(clientAddress(req({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" }), "x-forwarded-for")).toBe("203.0.113.9");
    expect(clientAddress(req({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 203.0.113.9" }), "x-forwarded-for")).toBe("203.0.113.9");
    expect(clientAddress(req({ "cf-connecting-ip": "203.0.113.9" }), "cf-connecting-ip")).toBe("203.0.113.9");
    expect(clientAddress(req({ "x-client": ["198.51.100.7", "203.0.113.9"] }), "x-client")).toBe("203.0.113.9");
  });

  it("uses the socket's address with no trusted header, or when it is missing", () => {
    expect(clientAddress(req({ "x-forwarded-for": "198.51.100.7" }), "")).toBe("10.0.0.9");
    expect(clientAddress(req({}), "cf-connecting-ip")).toBe("10.0.0.9");
  });
});
