import { afterEach, describe, expect, it, vi } from "vitest";
import { type AccountInfo, type Rpc, newSessionKey } from "@warren/session-signer";
import { LOCAL, ONYX } from "../src/config/networks.ts";
import { AdenaWallet } from "../src/play/adena.ts";
import { type AdenaResponse, asResponse, readAccount, readNetwork, succeeded, waitForAdena } from "../src/wallet/adenaApi.ts";

const ok = (type: string, data: unknown = {}): AdenaResponse => ({ code: 0, status: "success", type, message: "", data });
const fail = (code: number, type: string, data: unknown = {}): AdenaResponse => ({ code, status: "failure", type, message: "", data });

const KEY = newSessionKey();
const PUB = Buffer.from(KEY.pub).toString("base64");

/** window.adena as Adena v1.23 answers, with knobs. */
function fakeAdena(o: { on?: string; knows?: string[]; reject?: "connect" | "switch"; connected?: boolean; rpcUrl?: string } = {}) {
  const known = new Set(o.knows ?? ["gnoland-1", "onyx-1"]);
  let current = o.on ?? "gnoland-1";
  let connected = o.connected ?? false;
  const calls: string[] = [];
  const listeners: Record<string, ((v: string) => void)[]> = {};
  const api = {
    AddEstablish: vi.fn((_name: string, ids?: string | string[]) => {
      calls.push("AddEstablish");
      const want = Array.isArray(ids) ? ids : ids ? [ids] : [];
      if (want.some((c) => !known.has(c))) return Promise.resolve(fail(4001, "UNADDED_NETWORK"));
      if (o.reject === "connect") return Promise.resolve(fail(4000, "CONNECTION_REJECTED"));
      if (connected) return Promise.resolve(fail(4001, "ALREADY_CONNECTED"));
      connected = true;
      return Promise.resolve(ok("CONNECTION_SUCCESS"));
    }),
    GetAccount: vi.fn(() => {
      calls.push("GetAccount");
      return Promise.resolve(ok("GET_ACCOUNT", { status: "ACTIVE", address: KEY.address, coins: "12000000ugnot", publicKey: { "@type": "/tm.PubKeySecp256k1", value: PUB }, accountNumber: "3", sequence: "1", chainId: current }));
    }),
    GetNetwork: vi.fn(() => {
      calls.push("GetNetwork");
      return Promise.resolve(ok("GET_NETWORK", { chainId: current, networkName: current, rpcUrl: o.rpcUrl ?? (current === LOCAL.chainId ? LOCAL.rpcUrl : ONYX.rpcUrl) }));
    }),
    SwitchNetwork: vi.fn((id: string) => {
      calls.push(`SwitchNetwork ${id}`);
      if (!known.has(id)) return Promise.resolve(fail(4001, "UNADDED_NETWORK"));
      if (o.reject === "switch") return Promise.resolve(fail(4000, "SWITCH_NETWORK_REJECTED"));
      current = id;
      return Promise.resolve(ok("SWITCH_NETWORK_SUCCESS"));
    }),
    AddNetwork: vi.fn((n: { chainId: string; chainName: string; rpcUrl: string }) => {
      calls.push(`AddNetwork ${n.chainId} ${n.chainName}`);
      known.add(n.chainId);
      return Promise.resolve(ok("ADD_NETWORK_SUCCESS"));
    }),
    DoContract: vi.fn(() => Promise.resolve(fail(4000, "TRANSACTION_REJECTED"))),
    On: vi.fn((ev: string, cb: (v: string) => void) => { (listeners[ev] ??= []).push(cb); }),
  };
  return { api, calls, emit: (ev: string, v: string) => { (listeners[ev] ?? []).forEach((cb) => { cb(v); }); } };
}

function rpc(acct: Partial<AccountInfo> | null = null): Rpc {
  return {
    account: () => Promise.resolve(acct ? { address: KEY.address, accountNumber: "3", sequence: "1", ugnot: 7n, pubKeyB64: null, ...acct } : null),
  } as unknown as Rpc;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("Adena's answers", () => {
  it("reads an account and refuses junk", () => {
    const a = readAccount(ok("GET_ACCOUNT", { address: KEY.address, coins: "5ugnot", publicKey: { value: PUB }, chainId: "dev" }));
    expect(a).toEqual({ address: KEY.address, pubKeyB64: PUB, ugnot: 5n, chainId: "dev" });
    expect(readAccount(ok("GET_ACCOUNT", { address: "g1<script>" }))).toBeNull();
    expect(readAccount(ok("GET_ACCOUNT", { address: KEY.address, publicKey: { value: "<b>" } }))?.pubKeyB64).toBeNull();
    expect(readAccount(fail(1000, "NOT_CONNECTED"))).toBeNull();
  });

  it("reads a network, and wraps a malformed answer as a failure", () => {
    expect(readNetwork(ok("GET_NETWORK", { chainId: "dev", rpcUrl: "http://x" }))).toEqual({ chainId: "dev", rpcUrl: "http://x", networkName: "dev" });
    expect(readNetwork(ok("GET_NETWORK", {}))).toBeNull();
    const r = asResponse("nope");
    expect(succeeded(r)).toBe(false);
    expect(r.type).toBe("UNEXPECTED_ERROR");
    expect(succeeded(asResponse({ code: 0, status: "success", type: "X" }))).toBe(true);
  });

  it("waits a little for a slow extension", async () => {
    vi.stubGlobal("window", {});
    expect(await waitForAdena(0)).toBeNull();
    const f = fakeAdena();
    const w: { adena?: unknown } = {};
    vi.stubGlobal("window", w);
    setTimeout(() => { w.adena = f.api; }, 20);
    expect(await waitForAdena(1000, 5)).toBe(f.api);
  });
});

describe("connecting Adena (§3.6)", () => {
  it("adds and switches to a network Adena does not know", async () => {
    const f = fakeAdena();
    vi.stubGlobal("window", { adena: f.api });
    const w = new AdenaWallet(rpc({ ugnot: 9n }), { waitMs: 0 });
    const a = await w.connect(LOCAL);
    // (no second GetNetwork after the switch: it was read only for the endpoint notice, which is gone)
    expect(f.calls).toEqual(["AddEstablish", `AddNetwork dev Warren ${LOCAL.label}`, "AddEstablish", "GetNetwork", "SwitchNetwork dev", "GetAccount"]);
    expect(a).toEqual({ address: KEY.address, pubKeyB64: PUB, balance: 9n, chainId: "dev" });
    expect(w.notice).toBeNull();
  });

  it("accepts an existing connection and a network it is already on", async () => {
    const f = fakeAdena({ on: "onyx-1", connected: true });
    vi.stubGlobal("window", { adena: f.api });
    await new AdenaWallet(rpc(), { waitMs: 0 }).connect(ONYX);
    expect(f.calls).toEqual(["AddEstablish", "GetNetwork", "GetAccount"]);
  });

  it("says nothing when Adena knows the chain at its own node, as every Adena does for Onyx and mainnet", async () => {
    // Adena 1.24's built-in Onyx endpoint is not Warren's. Every DoContract names
    // Warren's endpoint (networkInfo), and Adena approves through it, so there
    // is nothing to tell the player (approve-transaction-main, v1.24.0).
    const f = fakeAdena({ on: "gnoland-1", rpcUrl: "https://onyx.rpc.onbloc.xyz" });
    vi.stubGlobal("window", { adena: f.api });
    const w = new AdenaWallet(rpc(), { waitMs: 0 });
    await w.connect(ONYX);
    expect(f.calls).toContain("SwitchNetwork onyx-1");
    expect(w.notice).toBeNull();
  });

  it("explains a declined connection or switch", async () => {
    vi.stubGlobal("window", { adena: fakeAdena({ reject: "connect" }).api });
    await expect(new AdenaWallet(rpc(), { waitMs: 0 }).connect(ONYX)).rejects.toThrow("You declined the connection in Adena.");
    vi.stubGlobal("window", { adena: fakeAdena({ reject: "switch" }).api });
    await expect(new AdenaWallet(rpc(), { waitMs: 0 }).connect(ONYX)).rejects.toThrow(/declined switch to Onyx testnet/);
  });

  it("says Adena is missing", async () => {
    vi.stubGlobal("window", {});
    await expect(new AdenaWallet(rpc(), { waitMs: 0 }).connect(ONYX)).rejects.toThrow(/isn't installed/);
  });

  it("passes account and network changes on", async () => {
    const f = fakeAdena({ on: "onyx-1" });
    vi.stubGlobal("window", { adena: f.api });
    const w = new AdenaWallet(rpc(), { waitMs: 0 });
    await w.connect(ONYX);
    const seen: string[] = [];
    w.onChange((e) => { seen.push(`${e.kind}:${e.value}`); });
    f.emit("changedAccount", "g1other");
    f.emit("changedNetwork", "gnoland-1");
    expect(seen).toEqual(["account:g1other", "network:gnoland-1"]);
  });

  it("asks Adena for every master command, naming the network", async () => {
    const f = fakeAdena({ on: "onyx-1" });
    vi.stubGlobal("window", { adena: f.api });
    const w = new AdenaWallet(rpc(), { waitMs: 0 });
    await w.connect(ONYX);
    const s = w.commandSigner();
    expect(s.asks).toBe(true);
    const msg = { type: "/vm.m_call" as const, value: { caller: KEY.address, send: "", max_deposit: "500000ugnot", pkg_path: ONYX.worldPath, func: "Do", args: ["drop feather"] } };
    await expect(s.send(msg, { gasUsed: 0n, events: [], depositUgnot: 0n }, "")).rejects.toThrow("You declined in Adena.");
    expect(f.api.DoContract).toHaveBeenCalledWith(
      { messages: [msg], memo: "warren", networkInfo: { chainId: ONYX.chainId, rpcUrl: ONYX.rpcUrl } },
      { withNotification: false, isVisibleResult: false },
    );
  });
});
