// The sinks against a real HTTP listener on 127.0.0.1 (no real webhook is
// ever called), and the configuration that names them.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, parseConfig } from "../src/config.ts";
import type { Notice } from "../src/notice.ts";
import { HttpError, jsonPayload, makeSink, redact } from "../src/sinks.ts";

const ZWSP = String.fromCodePoint(0x200b);

interface Hit {
  path: string;
  headers: IncomingMessage["headers"];
  body: unknown;
}
const hits: Hit[] = [];
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = req.url ?? "";
      hits.push({ path, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown });
      if (path.startsWith("/limited")) {
        res.writeHead(429, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "You are being rate limited.", retry_after: 1.25, global: false }));
      } else if (path.startsWith("/broken")) {
        res.writeHead(500);
        res.end("secret internals");
      } else if (path.startsWith("/moved")) {
        res.writeHead(302, { location: `${base}/hook` });
        res.end();
      } else {
        res.writeHead(204);
        res.end();
      }
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterAll(async () => {
  await new Promise<void>((ok) => server.close(() => { ok(); }));
});

const notice: Notice = {
  id: "WdbYpJOh#1",
  type: "Solved",
  subscription: "library",
  headline: "Someone escaped your room",
  parts: [{ u: "@here\n<@1>", max: 32 }, { t: " solved " }, { u: "library", max: 64 }, { t: "." }],
  attrs: { room: "gno.land/r/nym-warren001/rooms/library/v1", name: "@here\n<@1>", "evil\nkey": "x".repeat(600) },
  room: { path: "gno.land/r/nym-warren001/rooms/library/v1", slug: "library", owner: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5" },
  height: 199,
  tx: "WdbYpJOh",
  caller: "g1dmlew9yj47l5z07r7ctevvpntyuqrdztefa76t",
  url: "http://127.0.0.1:8888/r/nym-warren001/world/v1:room/library",
};

describe("sinks", () => {
  it("posts a Discord message that can ping no one", async () => {
    hits.length = 0;
    await makeSink("discord", { type: "discord", url: `${base}/discord/123/token`, username: "Warren" }).send(notice);
    expect(hits).toHaveLength(1);
    const h = hits[0];
    expect(h?.path).toBe("/discord/123/token");
    expect(h?.headers["content-type"]).toBe("application/json");
    expect(h?.body).toEqual({
      content: `**Someone escaped your room**\n@${ZWSP}here \\<@${ZWSP}1\\> solved library.\n-# height 199, tx WdbYpJOh - <http://127.0.0.1:8888/r/nym-warren001/world/v1:room/library>`,
      username: "Warren",
      allowed_mentions: { parse: [] },
      flags: 4,
    });
  });

  it("posts the event as JSON to a generic webhook, with its headers, the chain's strings cleaned", async () => {
    hits.length = 0;
    await makeSink("hook", { type: "webhook", url: `${base}/hook`, headers: { authorization: "Bearer local-test" } }).send(notice);
    const h = hits[0];
    expect(h?.headers["authorization"]).toBe("Bearer local-test");
    const body = h?.body as ReturnType<typeof jsonPayload>;
    expect(body).toEqual(jsonPayload(notice));
    expect(body["text"]).toBe("@here <@1> solved library.");
    expect(body["attrs"]).toEqual({
      room: "gno.land/r/nym-warren001/rooms/library/v1",
      name: "@here <@1>",
      "evil key": `${"x".repeat(497)}...`,
    });
    expect(body["height"]).toBe(199);
  });

  it("reads Discord's retry_after on a 429, and never echoes a failed response", async () => {
    const limited = makeSink("d", { type: "discord", url: `${base}/limited` }).send(notice);
    await expect(limited).rejects.toBeInstanceOf(HttpError);
    await expect(limited).rejects.toMatchObject({ status: 429, retryAfterMs: 1250 });
    const broken = makeSink("w", { type: "webhook", url: `${base}/broken` }).send(notice);
    await expect(broken).rejects.toMatchObject({ status: 500, message: "HTTP 500", retryAfterMs: undefined });
  });

  it("does not follow redirects", async () => {
    hits.length = 0;
    await expect(makeSink("w", { type: "webhook", url: `${base}/moved` }).send(notice)).rejects.toThrow();
    expect(hits.map((h) => h.path)).toEqual(["/moved"]);
  });

  it("writes one clean line to stdout", async () => {
    const out: string[] = [];
    await makeSink("console", { type: "stdout" }, { out: (s) => out.push(s) }).send(notice);
    expect(out).toEqual(["[h199] Someone escaped your room: @here <@1> solved library. http://127.0.0.1:8888/r/nym-warren001/world/v1:room/library (tx WdbYpJOh)\n"]);
  });

  it("keeps a webhook's secret path out of logs", () => {
    expect(redact("https://discord.com/api/webhooks/123/SECRET")).toBe("https://discord.com/...");
    expect(redact("not a url")).toBe("(bad url)");
  });
});

describe("config", () => {
  const ADDR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

  it("reads YAML, with env: values, defaults and the state path beside the file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "warren-notifier-config-"));
    try {
      const file = join(dir, "notifier.yaml");
      await writeFile(
        file,
        [
          "network: local",
          "start: 1",
          "sinks:",
          "  console: { type: stdout }",
          "  discord: { type: discord, url: 'env:TEST_DISCORD_URL' }",
          "  hook:",
          "    type: webhook",
          "    url: http://127.0.0.1:1/hook",
          "    headers: { Authorization: 'env:TEST_HOOK_TOKEN' }",
          "subscriptions:",
          "  - name: my rooms",
          `    owners: [${ADDR}]`,
          "    events: [Solved, Enter, Tip]",
          "    sinks: [console, discord]",
          "  - rooms: library",
          "    events: Flag",
          "    sink: hook",
          "    firstVisitOnly: false",
          "",
        ].join("\n"),
      );
      const c = await loadConfig(file, { TEST_DISCORD_URL: "https://discord.example/api/webhooks/1/x", TEST_HOOK_TOKEN: "Bearer t" });
      expect(c.network).toBe("local");
      expect(c.start).toBe(1);
      expect(c.pollSeconds).toBe(5);
      expect(c.state).toBe(join(dir, "notifier-state.json"));
      expect(c.sinks).toEqual({
        console: { type: "stdout" },
        discord: { type: "discord", url: "https://discord.example/api/webhooks/1/x" },
        hook: { type: "webhook", url: "http://127.0.0.1:1/hook", headers: { Authorization: "Bearer t" } },
      });
      expect(c.subscriptions).toEqual([
        { name: "my rooms", rooms: [], owners: [ADDR], events: ["Solved", "Enter", "Tip"], sinks: ["console", "discord"], firstVisitOnly: true, includeOwn: false },
        { name: "subscription 2", rooms: ["library"], owners: [], events: ["Flag"], sinks: ["hook"], firstVisitOnly: false, includeOwn: false },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses what it does not understand", () => {
    const ok = { subscriptions: [{ events: ["Solved"], sink: "stdout" }] };
    expect(parseConfig(ok).sinks).toEqual({ stdout: { type: "stdout" } });
    expect(parseConfig(ok).start).toBe("latest");
    const bad = (raw: unknown, msg: RegExp, envs: NodeJS.ProcessEnv = {}): void => {
      expect(() => parseConfig(raw, ".", envs)).toThrow(msg);
    };
    bad({ ...ok, extra: 1 }, /unknown key "extra"/);
    bad({ subscriptions: [] }, /non-empty list/);
    bad({ subscriptions: [{ events: ["Solve"], sink: "stdout" }] }, /"Solve" is not a world event/);
    bad({ subscriptions: [{ events: ["Solved"], sink: "nowhere" }] }, /no sink named "nowhere"/);
    bad({ subscriptions: [{ events: ["Solved"], sink: "stdout", owners: ["bob"] }] }, /"bob" is not an address/);
    bad({ subscriptions: [{ events: ["Solved"] }] }, /needs a sink/);
    bad({ ...ok, sinks: { d: { type: "discord", url: "env:NOPE" } } }, /NOPE, which is not set/);
    bad({ ...ok, sinks: { d: { type: "discord", url: "file:///etc/passwd" } } }, /must be http\(s\)/);
    bad({ ...ok, sinks: { d: { type: "sms" } } }, /must be stdout, discord or webhook/);
    bad({ ...ok, start: 0 }, /start must be/);
    bad({ ...ok, pollSeconds: 0 }, /pollSeconds/);
    bad({ subscriptions: [{ events: ["Solved"], sink: "stdout", includeOwn: "yes" }] }, /includeOwn must be true or false/);
  });
});
