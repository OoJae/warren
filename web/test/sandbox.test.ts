// The Warren sandbox as a network (docs/design-web.md §3.3): picked by the
// build only, its chain id read from /health at boot, its banner, its
// faucet, no gnoweb links, its Workshop path rule, and a burner per chain id,
// so that a nightly wipe (a new chain id) starts a new burner by itself.
import { describe, expect, it, vi } from "vitest";
import { type Vault, type VaultMeta, burnerId, createRpc, keyFromMnemonic } from "@warren/session-signer";
import { WarrenTxError } from "@warren/session-signer/core";
import { LOCAL, MAINNET, ONYX, SANDBOX, SANDBOX_MAX_TX_GAS, pickNetwork, reviewsRooms } from "../src/config/networks.ts";
import { joinTerms } from "../src/config/site.ts";
import { ownAddressProblem, pathProblem, roomPath } from "../src/build/files.ts";
import { unlistedNote } from "../src/build/Watch.tsx";
import { BOOT_NOTICE, type BootProblem, bootSandbox } from "../src/sandbox/boot.ts";
import { bannerView, inWords, utcTime, wasReset } from "../src/sandbox/banner.ts";
import { askFaucet, retryAfterOf } from "../src/sandbox/faucet.ts";
import { HealthError, type SandboxHealth, parseHealth, readHealth, sandboxUrl } from "../src/sandbox/health.ts";
import { BurnerWallet } from "../src/play/burner.ts";
import { ghost } from "../src/command/ghost.ts";
import { parse } from "../src/command/grammar.ts";
import { errorLines } from "../src/terminal/errors.ts";
import { accountUrl, ghostPageUrl, journeyUrl, roomRecordUrl, sourceUrl, worldHomeUrl } from "../src/world/links.ts";
import { json, room } from "./helpers.ts";

const RPC = "http://sandbox.test:8080";
const ADDR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

const HEALTH = {
  chainId: "warren-sandbox-261214-1300", phase: "up", height: 120,
  nextReset: "2026-12-15T04:00:00.000Z", lastReset: "2026-12-14T13:00:41.000Z",
  rooms: 7, listed: 7, faucet: { dripUgnot: "5000000", sent: 0, leftUgnot: "2000000000" },
};
const health = (patch: Record<string, unknown> = {}): SandboxHealth => parseHealth({ ...HEALTH, ...patch });

/** A fetch that answers each call from a list, and records the URLs and bodies it was given. */
function scripted(answers: (Response | Error)[]): { fetch: typeof fetch; urls: string[]; bodies: string[] } {
  const urls: string[] = [];
  const bodies: string[] = [];
  const f = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    urls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    bodies.push(typeof init?.body === "string" ? init.body : "");
    const a = answers.shift();
    if (a === undefined) return Promise.reject(new Error("no more answers"));
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
  };
  return { fetch: f, urls, bodies };
}

describe("picking the network", () => {
  const booted = health();

  it("takes the sandbox from the build only, with the build's RPC and /health's chain id", () => {
    const n = pickNetwork({ DEV: false, VITE_WARREN_NETWORK: "sandbox", VITE_RPC_URL: RPC }, null, booted);
    expect(n.key).toBe("sandbox");
    expect(n.chainId).toBe("warren-sandbox-261214-1300");
    expect(n.rpcUrl).toBe(RPC);
    expect(n.label).toBe("Warren sandbox");
    expect(n.shortLabel).toBe("Sandbox");
    expect(n.label + n.shortLabel).not.toMatch(/testnet|gno\.land/iu);
    expect(n.instantPlay).toBe(true);
    expect([n.indexerUrl, n.gpasUrl, n.faucetUrl, n.trialAddress, n.gnowebUrl]).toEqual([null, null, null, null, null]);
    expect(n.worldPath).toBe("gno.land/r/nym-warren001/world/v1");
  });

  it("keeps the sandbox's chain id and gnoweb whatever else the page says", () => {
    const n = pickNetwork({
      DEV: true, VITE_WARREN_NETWORK: "sandbox", VITE_RPC_URL: RPC, VITE_GNOWEB_URL: "http://127.0.0.1:8888",
      VITE_WARREN_TRIAL_ADDRESS: ADDR,
    }, "?net=onyx", booted);
    expect(n.key).toBe("sandbox");
    expect(n.gnowebUrl).toBeNull();
    expect(n.trialAddress).toBeNull();
    // a dev page cannot switch to the sandbox with ?net=: it has no chain id to sign for until /health says
    expect(pickNetwork({ DEV: true }, "?net=sandbox", null).key).toBe("local");
  });

  it("picks the other networks as before", () => {
    expect(pickNetwork({ DEV: false, VITE_WARREN_NETWORK: "onyx" }, null, null)).toMatchObject({ key: "onyx", chainId: "onyx-1", gnowebUrl: ONYX.gnowebUrl });
    expect(pickNetwork({ DEV: false }, null, null).key).toBe("onyx");
    expect(pickNetwork({ DEV: true }, null, null).key).toBe("local");
    expect(pickNetwork({ DEV: true }, "?net=mainnet", null).key).toBe("mainnet");
    expect(pickNetwork({ DEV: false }, "?net=mainnet", null).key).toBe("onyx");
    expect(pickNetwork({ DEV: false, VITE_WARREN_NETWORK: "local", VITE_RPC_URL: "http://127.0.0.1:1" }, null, null).rpcUrl).toBe("http://127.0.0.1:1");
    expect(pickNetwork({ DEV: false, VITE_WARREN_NETWORK: "onyx", VITE_WARREN_TRIAL_ADDRESS: ADDR }, null, null).trialAddress).toBe(ADDR);
  });

  it("reviews rooms only where the stewards list them", () => {
    expect([ONYX, MAINNET, LOCAL, SANDBOX].map(reviewsRooms)).toEqual([true, true, false, false]);
    expect(SANDBOX_MAX_TX_GAS).toBe(500_000_000n);
  });
});

describe("the sandbox's /health", () => {
  it("is read beside the RPC", () => {
    expect(sandboxUrl(RPC, "health")).toBe(`${RPC}/health`);
    expect(sandboxUrl(`${RPC}/`, "faucet")).toBe(`${RPC}/faucet`);
    expect(sandboxUrl("https://host.test/sandbox/", "health")).toBe("https://host.test/sandbox/health");
  });

  it("parses what the sandbox answers", () => {
    const h = health();
    expect(h).toMatchObject({ chainId: HEALTH.chainId, phase: "up", height: 120, rooms: 7, listed: 7, dripUgnot: 5_000_000n, lastReset: HEALTH.lastReset });
    expect(h.nextReset?.toISOString()).toBe(HEALTH.nextReset);
    expect(health({ phase: "resetting", height: null, lastReset: null, faucet: {} })).toMatchObject({ phase: "resetting", height: null, lastReset: null, dripUgnot: null });
  });

  it("refuses an answer that is not a sandbox's", () => {
    for (const bad of [null, [], "up", { phase: "up" }, { ...HEALTH, chainId: "" }, { ...HEALTH, chainId: "a b" }, { ...HEALTH, phase: "maybe" }]) {
      expect(() => parseHealth(bad)).toThrow(HealthError);
    }
    // a sandbox build never signs for a network real GNOT live on
    for (const chainId of ["gnoland-1", "onyx-1"]) expect(() => parseHealth({ ...HEALTH, chainId })).toThrow(/not a sandbox/u);
  });

  it("tells unreachable from wrong", async () => {
    const off = await readHealth(RPC, scripted([new TypeError("Failed to fetch")]).fetch).catch((e: unknown) => e);
    expect(off).toBeInstanceOf(HealthError);
    expect((off as HealthError).bad).toBe(false);
    const down = await readHealth(RPC, scripted([json({}, 502)]).fetch).catch((e: unknown) => e);
    expect((down as HealthError).bad).toBe(false);
    const html = await readHealth(RPC, scripted([new Response("<html>", { status: 200 })]).fetch).catch((e: unknown) => e);
    expect((html as HealthError).bad).toBe(true);
  });
});

describe("the boot step", () => {
  const instant = (): Promise<void> => Promise.resolve();

  it("boots at once on a sandbox that is up, with its chain id", async () => {
    const s = scripted([json(HEALTH)]);
    const h = await bootSandbox({ rpcUrl: RPC, root: null, fetch: s.fetch, wait: instant });
    expect(h.chainId).toBe("warren-sandbox-261214-1300");
    expect(s.urls).toEqual([`${RPC}/health`]);
  });

  it("waits out an unreachable or resetting sandbox, and boots on the chain that comes up", async () => {
    const seen: BootProblem[] = [];
    const s = scripted([new TypeError("Failed to fetch"), json({ ...HEALTH, phase: "starting" }), json({ ...HEALTH, phase: "failed" }), json({ ...HEALTH, chainId: "warren-sandbox-261215-0400" })]);
    const h = await bootSandbox({ rpcUrl: RPC, root: null, fetch: s.fetch, wait: instant, onProblem: (p) => { seen.push(p); } });
    expect(seen).toEqual(["unreachable", "resetting", "failed"]);
    expect(h.chainId).toBe("warren-sandbox-261215-0400");
  });

  it("says why in plain words, and tries again by itself unless the server is the wrong one", () => {
    expect(BOOT_NOTICE.unreachable.title).toBe("The sandbox cannot be reached");
    expect(BOOT_NOTICE.unreachable.retryMs).toBe(30_000);
    expect(BOOT_NOTICE.resetting.title).toBe("The sandbox is being reset");
    expect(BOOT_NOTICE.bad.retryMs).toBeNull();
  });
});

describe("the sandbox banner", () => {
  const now = new Date("2026-12-14T22:48:00Z");
  const boot = health();

  it("says it is wiped nightly, and when next", () => {
    const v = bannerView({ boot, latest: boot, unreachable: false, rpc503: false, now });
    expect(v.kind).toBe("wipe");
    expect(v.reload).toBe(false);
    expect(v.text).toBe("A throwaway chain, wiped every night with everything on it: next wipe 04:00 UTC, in 5 h 12 min.");
    expect(v.short).toBe("Wiped nightly: next 04:00 UTC, in 5 h 12 min.");
    expect(inWords(30_000)).toBe("under a minute");
    expect(inWords(7 * 60_000)).toBe("7 min");
    expect(utcTime(new Date("2026-12-15T04:00:00Z"))).toBe("04:00 UTC");
  });

  it("says it is being reset while /health is not up, or the RPC answers 503", () => {
    for (const phase of ["resetting", "starting"]) {
      expect(bannerView({ boot, latest: health({ phase }), unreachable: false, rpc503: false, now }).kind).toBe("resetting");
    }
    const v = bannerView({ boot, latest: boot, unreachable: false, rpc503: true, now });
    expect(v.kind).toBe("resetting");
    expect(v.text).toContain("being reset");
    expect(bannerView({ boot, latest: health({ phase: "failed" }), unreachable: false, rpc503: false, now }).kind).toBe("down");
  });

  it("asks for a reload once another chain is up", () => {
    const next = health({ chainId: "warren-sandbox-261215-0400", lastReset: "2026-12-15T04:00:40.000Z", nextReset: "2026-12-16T04:00:00.000Z" });
    const v = bannerView({ boot, latest: next, unreachable: false, rpc503: false, now });
    expect(v.kind).toBe("reset");
    expect(v.reload).toBe(true);
    expect(v.text).toBe("The sandbox was reset. Reload to play on the new chain.");
    // still coming up: being reset, no reload yet
    expect(bannerView({ boot, latest: { ...next, phase: "resetting" }, unreachable: false, rpc503: false, now }).kind).toBe("resetting");
    // a sandbox that keeps one chain id was still reset when its last reset is later
    expect(wasReset(boot, health({ lastReset: "2026-12-15T04:00:40.000Z" }))).toBe(true);
    expect(wasReset(boot, health())).toBe(false);
  });

  it("says so when /health stops answering", () => {
    const v = bannerView({ boot, latest: boot, unreachable: true, rpc503: false, now });
    expect(v.kind).toBe("quiet");
    expect(v.text).toMatch(/^The sandbox is not answering just now\. /u);
  });
});

describe("the sandbox's faucet", () => {
  it("posts the address and shows the answer", async () => {
    const s = scripted([json({ ok: true, message: "Sent 5000000 ugnot.", hash: "CX/tWVpbYK7qZimsjDjeKN7+GaxnD0gkaCUjUK8uSec=", ugnot: "5000000" })]);
    const a = await askFaucet(RPC, ADDR, s.fetch);
    expect(s.urls).toEqual([`${RPC}/faucet`]);
    expect(JSON.parse(s.bodies[0] ?? "")).toEqual({ address: ADDR });
    expect(a).toEqual({ ok: true, status: 200, message: "Sent 5000000 ugnot.", hash: "CX/tWVpbYK7qZimsjDjeKN7+GaxnD0gkaCUjUK8uSec=", retryAfterSec: null });
  });

  it("shows a 429's message and its Retry-After", async () => {
    const res = new Response(JSON.stringify({ ok: false, message: "One drip per 60 seconds; try again in 42 s." }), { status: 429, headers: { "content-type": "application/json", "retry-after": "42" } });
    const a = await askFaucet(RPC, ADDR, scripted([res]).fetch);
    expect(a).toMatchObject({ ok: false, status: 429, message: "One drip per 60 seconds; try again in 42 s.", retryAfterSec: 42 });
  });

  it("shows a 403 for a site it does not answer, and a refusal the browser hides", async () => {
    const forbidden = await askFaucet(RPC, ADDR, scripted([json({ ok: false, message: "The faucet answers this sandbox's own page and programs, not a page on another site." }, 403)]).fetch);
    expect(forbidden).toMatchObject({ ok: false, status: 403, message: "The faucet answers this sandbox's own page and programs, not a page on another site.", retryAfterSec: null });
    // no body: our words
    expect((await askFaucet(RPC, ADDR, scripted([new Response("", { status: 403 })]).fetch)).message).toBe("The sandbox's faucet does not answer this site.");
    // a CORS refusal reaches the page as a failed fetch, with nothing to read
    const hidden = await askFaucet(RPC, ADDR, scripted([new TypeError("Failed to fetch")]).fetch);
    expect(hidden).toMatchObject({ ok: false, status: 0 });
    expect(hidden.message).toMatch(/did not answer this page/u);
  });

  it("reads Retry-After as seconds or a date, and shows the message as one line of text", async () => {
    expect(retryAfterOf("120")).toBe(120);
    expect(retryAfterOf(null)).toBeNull();
    expect(retryAfterOf("soon")).toBeNull();
    expect(retryAfterOf(new Date(Date.UTC(2026, 11, 14, 13, 1, 0)).toUTCString(), Date.UTC(2026, 11, 14, 13, 0, 0))).toBe(60);
    const a = await askFaucet(RPC, ADDR, scripted([json({ ok: false, message: "line one\nline two‮" }, 503)]).fetch);
    expect(a.message).toBe("line one line two");
  });
});

describe("no gnoweb on the sandbox", () => {
  const path = "gno.land/r/nym-warren001/rooms/commons/v1";

  it("builds no gnoweb link at all", () => {
    expect([sourceUrl(SANDBOX, path), ghostPageUrl(SANDBOX, "commons"), roomRecordUrl(SANDBOX, "commons"), journeyUrl(SANDBOX, "ada"), worldHomeUrl(SANDBOX), accountUrl(SANDBOX, ADDR)])
      .toEqual([null, null, null, null, null, null]);
    // the others still link
    expect(sourceUrl(LOCAL, path)).toBe("http://127.0.0.1:8888/r/nym-warren001/rooms/commons/v1$source");
    expect(accountUrl(ONYX, ADDR)).toBe(`https://onyx.testnets.gno.land/u/${ADDR}`);
  });

  it("answers a ghost's @source with the path and no link", () => {
    const r = ghost(parse("@source"), { net: SANDBOX, room: room("commons"), directory: null, spawnPath: null, spawnSlug: null, players: null });
    if (r.kind !== "lines") throw new Error(r.kind);
    expect(r.lines.map((l) => l.text).join("\n")).toBe("This room is gno.land/r/nym-warren001/rooms/commons/v1. Warren sandbox runs no gnoweb, so there is no page of its code to link to.");
    expect(r.lines.some((l) => l.tokens?.some((t) => t.act !== undefined))).toBe(false);
  });

  it("says sandbox, not testnet, in the ghost's join hint", () => {
    expect(joinTerms(SANDBOX, null).map((t) => t.text).join("")).toBe(" to join (sandbox, free).");
  });
});

describe("the Workshop on the sandbox", () => {
  const signer = ADDR;

  it("takes a room only under the signer's own address", () => {
    const mine = roomPath(signer, "cellar", 1);
    expect(pathProblem(mine)).toBe("");
    expect(ownAddressProblem(mine, signer)).toBe("");
    expect(ownAddressProblem(roomPath("nym-warren001", "cellar", 1), signer)).toBe(`on the sandbox a room goes under your own address: gno.land/r/${signer}/…`);
    expect(ownAddressProblem(roomPath("g1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", "cellar", 1), signer)).not.toBe("");
    // nothing to say before a key is connected
    expect(ownAddressProblem(roomPath("yourname", "cellar", 1), null)).toBe("");
  });

  it("says the lister lists a room the code check passes, and that nobody reads it", () => {
    const note = unlistedNote(true, SANDBOX);
    expect(note).toContain("lists a room within seconds if the Workshop's code check finds no errors");
    expect(note).toContain("nobody reads the code");
    expect(unlistedNote(false, SANDBOX)).toBe(note);
    expect(unlistedNote(true, ONYX)).toContain("until the stewards have read it");
  });
});

describe("a burner per chain id", () => {
  /** The vault's burner calls, in memory: one burner per chain id, never replaced (vault.ts). */
  function memVault(): Vault {
    const words = new Map<string, string>();
    const meta = async (chainId: string, w: string): Promise<VaultMeta> => ({ id: burnerId(chainId), address: (await keyFromMnemonic(w)).address, pubB64: "", createdAt: 0 });
    const nope = (): Promise<never> => Promise.reject(new Error("not in this test"));
    return {
      saveSession: nope, loadSession: nope, list: nope, remove: nope, close: () => undefined,
      async saveBurner(chainId, w) {
        if (words.has(chainId)) throw new Error("a burner is never replaced");
        words.set(chainId, w);
        return meta(chainId, w);
      },
      async loadBurner(chainId) {
        const w = words.get(chainId);
        return w === undefined ? null : { mnemonic: w, key: await keyFromMnemonic(w), meta: await meta(chainId, w) };
      },
    };
  }

  it("starts a new burner by itself on the chain a wipe brings", async () => {
    const vault = memVault();
    const rpc = createRpc(RPC);
    const before = { ...SANDBOX, rpcUrl: RPC, chainId: "warren-sandbox-261214-1300" };
    const after = { ...SANDBOX, rpcUrl: RPC, chainId: "warren-sandbox-261215-0400" };
    expect(await BurnerWallet.load(rpc, vault, before)).toBeNull();
    const first = await BurnerWallet.create(rpc, vault, before);
    expect((await BurnerWallet.load(rpc, vault, before))?.address).toBe(first.address);
    // after the wipe the page boots with the new chain id: no burner there, so the dialog offers a new key
    expect(await BurnerWallet.load(rpc, vault, after)).toBeNull();
    const second = await BurnerWallet.create(rpc, vault, after);
    expect(second.address).not.toBe(first.address);
    expect((await BurnerWallet.load(rpc, vault, after))?.address).toBe(second.address);
  });
});

describe("an account with no GNOT on the sandbox", () => {
  it("is pointed at the sandbox's faucet, not at a testnet's", async () => {
    vi.resetModules();
    vi.doMock("../src/config/networks.ts", async (load) => ({
      ...(await load<typeof import("../src/config/networks.ts")>()),
      network: { ...SANDBOX, rpcUrl: RPC, chainId: "warren-sandbox-261214-1300" },
    }));
    const { errorLines: lines } = await import("../src/terminal/errors.ts");
    const out = lines(new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: "Your account has no GNOT yet.", detail: ADDR }));
    const hint = out.find((l) => l.text.startsWith("Ask the sandbox's faucet"));
    expect(hint?.tokens?.find((t) => t.act)?.act).toEqual({ dialog: "burner" });
    expect(out.some((l) => /testnet/u.test(l.text))).toBe(false);
    vi.doUnmock("../src/config/networks.ts");
    vi.resetModules();
    // and elsewhere nothing changes
    expect(errorLines(new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: "x", detail: "" })).some((l) => l.text.startsWith("Ask the sandbox"))).toBe(false);
  });
});
