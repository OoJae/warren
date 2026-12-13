// A stand-in for the Adena extension (docs/design-web.md §6.3): Playwright
// injects `window.adena` before any page script runs, and every call crosses
// a binding to Node, where a local key plays the wallet. It answers in
// Adena's documented shapes ({code, status, type, message, data}; resolve,
// never throw), validates messages the way Adena's executor does, signs with
// the signer package and broadcasts to the local chain with
// broadcast_tx_sync, as Adena does for a dApp: TRANSACTION_SUCCESS means
// "passed CheckTx", and the page must look the tx up by hash. Local dev
// chains only; the key is a throwaway funded from gnodev's test1.
//
// It records every call so a test can count approvals and read payloads, and
// can be told to decline, to act as an Adena too old for sessions, or to
// emit changedAccount / changedNetwork.

import type { Page } from "@playwright/test";
import {
  type AdenaMessage, type KeyPair, WarrenTxError, createRpc, feeFor, gasWantedFor, keySigner, newSessionKey, revokeMessage,
  signTx, toBase64,
} from "@warren/session-signer";

export type AdenaMode = "approve" | "reject" | "old";

export interface AdenaCall {
  readonly method: string;
  readonly args: readonly unknown[];
}

export interface AdenaContract {
  readonly messages: readonly AdenaMessage[];
  readonly memo: string;
  readonly networkInfo: { chainId: string; rpcUrl: string } | null;
  /** the type Adena answered with */
  readonly answer: string;
  /** the tx it broadcast (base64 hash), if any */
  readonly hash: string | null;
}

export interface AdenaMock {
  readonly key: KeyPair;
  readonly address: string;
  /** every call, in order */
  readonly calls: AdenaCall[];
  /** every DoContract, approved or not */
  readonly contracts: AdenaContract[];
  /** what the next DoContracts do (default approve) */
  mode: AdenaMode;
  /**
   * Test knob, not an Adena feature: sign grants that expire this many seconds
   * after the chain's clock instead of when the page asked (null: as asked).
   */
  grantExpiresIn: number | null;
  /** session keys this wallet granted (33-byte public keys), newest last */
  readonly granted: Uint8Array[];
  /** Revoke a granted session behind the page's back (as if from another tab or Adena's own UI). */
  revokeOutOfBand(pub: Uint8Array): Promise<void>;
  /** Fire Adena's changedAccount / changedNetwork listeners in the page. */
  emit(page: Page, event: "changedAccount" | "changedNetwork", value: string): Promise<void>;
  readonly approvals: () => number;
}

export interface AdenaMockOptions {
  readonly rpc: string;
  readonly chainId: string;
  /** the network Adena is on when the page connects (default gnoland-1, so the page must switch) */
  readonly startChain?: string;
  /** networks Adena knows before the page asks (default mainnet and Onyx: the local chain must be added) */
  readonly knows?: readonly string[];
  readonly key?: KeyPair;
}

type Resp = { code: number; status: "success" | "failure"; type: string; message: string; data: unknown };

const ok = (type: string, message: string, data: unknown = {}): Resp => ({ code: 0, status: "success", type, message, data });
const fail = (code: number, type: string, message: string, data: unknown = {}): Resp => ({ code, status: "failure", type, message, data });

// tm2-js-client's TM2Error names, which Adena stringifies into data.error.
const TM2_NAMES: ReadonlyMap<string, string> = new Map([
  ["/std.UnauthorizedError", "unauthorized error"],
  ["/std.InsufficientFundsError", "insufficient funds error"],
  ["/std.UnknownAddressError", "unknown address error"],
  ["/std.OutOfGasError", "out of gas error"],
  ["/std.InsufficientFeeError", "insufficient fee error"],
  ["/std.SessionExpiredError", "session expired error"],
  ["/std.SessionNotFoundError", "session not found error"],
  ["/std.SessionLimitError", "session limit error"],
  ["/std.SessionNotAllowedError", "session not allowed error"],
  ["/std.InvalidSequenceError", "invalid sequence error"],
]);

const str = (v: unknown): v is string => typeof v === "string";
const rec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Adena's executor checks (validation-message.ts): a bad message is INVALID_FORMAT, an unknown type UNSUPPORTED_TYPE. */
function validate(messages: unknown): Resp | null {
  if (!Array.isArray(messages) || messages.length === 0) return fail(1002, "INVALID_FORMAT", "The transaction is in an invalid format.");
  for (const m of messages as unknown[]) {
    if (!rec(m) || !str(m["type"]) || !rec(m["value"])) return fail(1002, "INVALID_FORMAT", "The transaction is in an invalid format.");
    const v = m["value"];
    switch (m["type"]) {
      case "/vm.m_call":
        if (!str(v["caller"]) || !str(v["send"]) || !str(v["pkg_path"]) || !str(v["func"]) || !Array.isArray(v["args"])) {
          return fail(1002, "INVALID_FORMAT", "The transaction is in an invalid format.");
        }
        break;
      case "/auth.m_create_session": {
        const k = v["session_key"];
        const paths = v["allow_paths"];
        if (!str(v["creator"]) || v["creator"] === "" || !rec(k) || !str(k["type_url"]) || !str(k["value"])
          || !Array.isArray(paths) || !paths.every((p) => str(p) && p !== "")) {
          return fail(1002, "INVALID_FORMAT", "The transaction is in an invalid format.");
        }
        break;
      }
      case "/auth.m_revoke_session": {
        const k = v["session_key"];
        if (!str(v["creator"]) || v["creator"] === "" || !rec(k) || !str(k["type_url"]) || !str(k["value"])) {
          return fail(1002, "INVALID_FORMAT", "The transaction is in an invalid format.");
        }
        break;
      }
      default:
        return fail(4005, "UNSUPPORTED_TYPE", "Adena does not support the requested transaction type.");
    }
  }
  return null;
}

function signerOf(m: AdenaMessage): string {
  return m.type === "/vm.m_call" ? m.value.caller : m.value.creator;
}

/** The chain's error as Adena reports it: TRANSACTION_FAILED with data {hash, error: String(TM2Error), log}. */
function failed(e: WarrenTxError | { type: string; log: string }, hash = ""): Resp {
  let type: string;
  let log: string;
  if (e instanceof WarrenTxError) {
    const sp = e.detail.indexOf(" ");
    const head = sp > 0 ? e.detail.slice(0, sp) : e.detail;
    type = head.startsWith("/") ? head : "";
    log = type === "" ? e.detail : e.detail.slice(sp + 1);
  } else {
    type = e.type;
    log = e.log;
  }
  const name = TM2_NAMES.get(type);
  const error = name !== undefined ? `Error: ${name}` : type !== "" ? `Error: unknown error: ${type}` : "Error: internal error";
  return fail(4001, "TRANSACTION_FAILED", "Adena could not execute the transaction.", { hash, error, log });
}

async function rpcCall(rpc: string, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as Record<string, unknown>;
  return j;
}

export async function installAdenaMock(page: Page, o: AdenaMockOptions): Promise<AdenaMock> {
  const key = o.key ?? newSessionKey();
  const rpc = createRpc(o.rpc, { retryDelaysMs: [300, 600] });
  const local = keySigner(rpc, o.chainId, key);
  const known = new Map<string, string>((o.knows ?? ["gnoland-1", "onyx-1"]).map((c) => [c, c === "onyx-1" ? "https://rpc.onyx.testnets.gno.land:443" : "https://rpc.gno.land:443"]));
  let current = o.startChain ?? "gnoland-1";
  let connected = false;
  let lastSeq: bigint | null = null;
  let busy: Promise<unknown> = Promise.resolve();

  const mock: AdenaMock = {
    key,
    address: key.address,
    calls: [],
    contracts: [],
    mode: "approve",
    grantExpiresIn: null,
    granted: [],
    async revokeOutOfBand(pub) {
      await local.send([revokeMessage(key.address, pub)], "revoked elsewhere");
    },
    async emit(p, event, value) {
      await p.evaluate(([ev, v]) => { (window as unknown as { __adenaEmit: (e: string, v: string) => void }).__adenaEmit(ev, v); }, [event, value] as const);
    },
    approvals: () => mock.contracts.filter((c) => c.answer === "TRANSACTION_SUCCESS").length,
  };

  const account = async (): Promise<Resp> => {
    const a = await rpc.account(key.address);
    return ok("GET_ACCOUNT", "Get Account Information.", {
      status: a ? "ACTIVE" : "IN_ACTIVE",
      address: key.address,
      coins: `${(a?.ugnot ?? 0n).toString()}ugnot`,
      publicKey: { "@type": "/tm.PubKeySecp256k1", value: toBase64(key.pub) },
      accountNumber: a?.accountNumber ?? "0",
      sequence: a?.sequence ?? "0",
      chainId: current,
    });
  };

  /** Sign as Adena does after the approval, broadcast with broadcast_tx_sync. */
  async function approve(msgs: AdenaMessage[], memo: string): Promise<{ resp: Resp; hash: string | null }> {
    let sim;
    try {
      sim = await local.simulate(msgs);
    } catch (e) {
      if (e instanceof WarrenTxError) return { resp: failed(e), hash: null };
      throw e;
    }
    const [a, price] = await Promise.all([rpc.account(key.address), rpc.gasPrice()]);
    if (!a) return { resp: failed({ type: "/std.UnknownAddressError", log: `account ${key.address} does not exist` }), hash: null };
    let seq = BigInt(a.sequence);
    if (lastSeq !== null && lastSeq >= seq) seq = lastSeq + 1n;
    const gasWanted = gasWantedFor(sim.gasUsed);
    const tx = signTx({ msgs, gasWanted, feeUgnot: feeFor(gasWanted, price) || 1n, memo }, key, { chainId: o.chainId, accountNumber: a.accountNumber, sequence: seq.toString() });
    const body = await rpcCall(o.rpc, "broadcast_tx_sync", { tx: toBase64(tx) });
    // ResultBroadcastTx: {error, data, Log, hash} (tm2-js-client reads `error` and `Log`); older nodes nest a ResponseBase
    const r = rec(body["result"]) ? body["result"] : {};
    const base = rec(r["ResponseBase"]) ? r["ResponseBase"] : r;
    const err = base["error"] ?? base["Error"] ?? null;
    const rawLog = base["Log"] ?? base["log"];
    const hash = str(r["hash"]) ? r["hash"] : "";
    if (body["error"] !== undefined || err !== null) {
      const type = rec(err) && str(err["@type"]) ? err["@type"] : "";
      return { resp: failed({ type, log: str(rawLog) ? rawLog : JSON.stringify(body["error"] ?? "") }, hash), hash: null };
    }
    lastSeq = seq;
    for (const m of msgs) {
      if (m.type === "/auth.m_create_session") mock.granted.push(Uint8Array.from(Buffer.from(m.value.session_key.value, "base64")).slice(2));
    }
    return { resp: ok("TRANSACTION_SUCCESS", "Transaction has been successfully executed.", { hash, height: "", checkTx: {}, deliverTx: {} }), hash };
  }

  async function doContract(params: unknown): Promise<Resp> {
    if (!connected) return fail(1000, "NOT_CONNECTED", "A connection has not been established.");
    const p = rec(params) ? params : {};
    const bad = validate(p["messages"]);
    const msgs = (Array.isArray(p["messages"]) ? p["messages"] : []) as AdenaMessage[];
    const memo = str(p["memo"]) ? p["memo"] : "";
    const ni = rec(p["networkInfo"]) && str(p["networkInfo"]["chainId"]) && str(p["networkInfo"]["rpcUrl"]) ? { chainId: p["networkInfo"]["chainId"], rpcUrl: p["networkInfo"]["rpcUrl"] } : null;
    const record = (resp: Resp, hash: string | null): Resp => {
      mock.contracts.push({ messages: msgs, memo, networkInfo: ni, answer: resp.type, hash });
      return resp;
    };
    if (bad) return record(bad, null);
    // networkInfo: Adena switches before it asks (a network it does not know is refused)
    if (ni && ni.chainId !== current) {
      if (!known.has(ni.chainId)) return record(fail(4001, "UNADDED_NETWORK", "The network has not been added on Adena."), null);
      current = ni.chainId;
    }
    if (msgs.some((m) => signerOf(m) !== key.address)) return record(fail(3001, "ACCOUNT_MISMATCH", "The account does not match the caller."), null);
    if (mock.mode === "old" && msgs.some((m) => m.type !== "/vm.m_call")) return record(fail(4005, "UNSUPPORTED_TYPE", "Adena does not support the requested transaction type."), null);
    if (mock.mode === "reject") return record(fail(4000, "TRANSACTION_REJECTED", "The transaction has been rejected by the user."), null);
    if (current !== o.chainId) return record(failed({ type: "", log: `Adena is on ${current}, not ${o.chainId}` }), null);
    const n = mock.grantExpiresIn;
    const signed = n === null ? msgs : await Promise.all(msgs.map(async (m): Promise<AdenaMessage> => (
      m.type === "/auth.m_create_session" ? { type: m.type, value: { ...m.value, expires_at: String((await rpc.status()).time + n) } } : m
    )));
    const { resp, hash } = await approve(signed, memo);
    return record(resp, hash);
  }

  async function handle(method: string, args: unknown[]): Promise<Resp> {
    mock.calls.push({ method, args });
    switch (method) {
      case "AddEstablish": {
        const ids = args[1];
        const want = Array.isArray(ids) ? ids.filter(str) : str(ids) ? [ids] : [];
        const unknown = want.find((c) => !known.has(c));
        if (unknown !== undefined) return fail(4001, "UNADDED_NETWORK", "The network has not been added on Adena.");
        if (mock.mode === "reject") return fail(4000, "CONNECTION_REJECTED", "The connection request has been rejected by the user.");
        if (connected) return fail(4001, "ALREADY_CONNECTED", "The account is already connected to this website.");
        connected = true;
        return ok("CONNECTION_SUCCESS", "The connection has been successfully established.");
      }
      case "GetAccount":
        return connected ? account() : fail(1000, "NOT_CONNECTED", "A connection has not been established.");
      case "GetNetwork":
        if (!connected) return fail(1000, "NOT_CONNECTED", "A connection has not been established.");
        return ok("GET_NETWORK", "Get Network Information.", { chainId: current, networkName: current, addressPrefix: "g", rpcUrl: known.get(current) ?? "", indexerUrl: null });
      case "SwitchNetwork": {
        const id = str(args[0]) ? args[0] : "";
        if (!known.has(id)) return fail(4001, "UNADDED_NETWORK", "The network has not been added on Adena.");
        if (id === current) return fail(4001, "REDUNDANT_CHANGE_REQUEST", "Unable to change to the current network.");
        current = id;
        return ok("SWITCH_NETWORK_SUCCESS", "The network has been successfully changed.", { chainId: id });
      }
      case "AddNetwork": {
        const n = rec(args[0]) ? args[0] : {};
        if (!str(n["chainId"]) || !str(n["rpcUrl"]) || !str(n["chainName"])) return fail(1002, "INVALID_FORMAT", "The transaction is in an invalid format.");
        if (known.has(n["chainId"])) return fail(4001, "NETWORK_ALREADY_EXISTS", "The network already exists.");
        known.set(n["chainId"], n["rpcUrl"]);
        return ok("ADD_NETWORK_SUCCESS", "The network has been successfully added.", { chainId: n["chainId"], chainName: n["chainName"], rpcUrl: n["rpcUrl"] });
      }
      case "DoContract": {
        // one pop-up at a time, as in Adena
        const run = busy.then(() => doContract(args[0]));
        busy = run.catch(() => undefined);
        return run;
      }
      case "SignTx":
        return fail(4005, "UNSUPPORTED_TYPE", "Adena does not support the requested transaction type.");
      default:
        return fail(9000, "UNEXPECTED_ERROR", `Adena mock: no ${method}`);
    }
  }

  await page.exposeFunction("__adenaBridge", async (method: string, argsJson: string): Promise<string> => {
    const args = JSON.parse(argsJson) as unknown[];
    try {
      return JSON.stringify(await handle(method, args));
    } catch (e) {
      return JSON.stringify(fail(9000, "UNEXPECTED_ERROR", e instanceof Error ? e.message : String(e)));
    }
  });
  await page.addInitScript(() => {
    type Bridge = (method: string, args: string) => Promise<string>;
    const w = window as unknown as { __adenaBridge: Bridge; adena?: unknown; __adenaEmit?: (e: string, v: string) => void };
    const listeners = new Map<string, ((v: string) => void)[]>([["changedAccount", []], ["changedNetwork", []]]);
    const call = (method: string) => async (...args: unknown[]): Promise<unknown> => JSON.parse(await w.__adenaBridge(method, JSON.stringify(args))) as unknown;
    w.adena = {
      version: "1.23.0-e2e",
      AddEstablish: call("AddEstablish"),
      GetAccount: call("GetAccount"),
      GetNetwork: call("GetNetwork"),
      DoContract: call("DoContract"),
      SignTx: call("SignTx"),
      SwitchNetwork: call("SwitchNetwork"),
      AddNetwork: call("AddNetwork"),
      On(event: string, cb: (v: string) => void): boolean {
        const l = listeners.get(event);
        if (!l) return false;
        l.push(cb);
        return true;
      },
    };
    w.__adenaEmit = (e, v) => { (listeners.get(e) ?? []).forEach((cb) => { cb(v); }); };
  });
  return mock;
}
