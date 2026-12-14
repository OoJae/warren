// A stand-in for the Adena extension (docs/design-web.md §6.3): Playwright
// injects `window.adena` before any page script runs, and every call crosses
// a binding to Node, where a local key plays the wallet. It answers in
// Adena's shapes ({code, status, type, message, data}; resolve, never throw),
// signs with the signer package and broadcasts to the local chain with
// broadcast_tx_sync, as Adena does for a dApp: TRANSACTION_SUCCESS means
// "passed CheckTx", and the page must look the tx up by hash. Local dev
// chains only; the key is a throwaway funded from gnodev's test1.
//
// What it copies from Adena v1.24.0 (onbloc/adena-wallet, tag
// adena-wallet/extension-v1.24.0). All of it comes from reading that source:
// the real extension has never been run against this suite.
//   - Format checks (inject/executor/executor.ts, validateMessages): calls,
//     package deploys and the session messages are taken; a bad shape is
//     INVALID_FORMAT, another type UNSUPPORTED_TYPE.
//   - A transaction made only of session messages is not simulated. It is
//     signed with the gasWanted and gasFee the page passed, or with Adena's
//     defaults when it passed none: 2,000,000,000 gas for 100,000 ugnot
//     (hooks/wallet/transaction-gas/session-admin-static-fee.ts,
//     services/transaction/transaction.ts createDocument). The chain refuses
//     the defaults: they are twenty times under its gas price.
//   - Any other transaction is simulated by the wallet, which sizes gas and
//     fee itself, whatever the page passed. A deploy is simulated with the
//     wallet's own signature. When the simulation fails the real approval
//     window shows the error and can only be closed, so the page hears
//     TRANSACTION_REJECTED and nothing else.
//   - The files of a package are signed in the order given: Adena does not
//     sort them (adena-module createMemPackage).
//   - A broadcast that passes CheckTx answers TRANSACTION_SUCCESS with data
//     {error: null, data, Log, hash}: the hash is lower-case hex and there is
//     no height (common/provider/gno/gno-provider.ts sendTransactionSync).
//     One CheckTx refuses answers TRANSACTION_FAILED with data {hash, error:
//     "Error: broadcast_tx_sync failed: <@type>", log}.
//   - A DoContract that names a network (networkInfo) is approved on that
//     chain through the endpoint it names, whether or not Adena knows the
//     chain, and Adena's own selected network does not change
//     (approve-transaction-main: makeDefaultNetworkInfo, then the wallet
//     provider's changeNetwork, which is not stored).
//   - Adena knows mainnet, Onyx and dev at its own built-in endpoints
//     (resources/chains/chains.json), never at Warren's.
//
//   - GetAccount reads the account from the chain, so an account that has
//     never signed has no public key (only with keyFromChain; by default the
//     stand-in always shares its key).
//
// What it does not copy: the approval window itself (side panel or pop-up),
// injection at document idle, a second request closing the first with
// UNEXPECTED_ERROR (here they queue), AddNetwork needing a connected site,
// the 5 s health check behind NETWORK_TIMEOUT, a session account selected in
// the wallet, Ledger and air-gap accounts, and the fee tiers (the gas here is
// sized as the signer package sizes it, from the wallet's own simulation).
//
// It records every call so a test can count approvals and read payloads, and
// can be told to decline, to act as an Adena too old for sessions, to refuse
// a call and a session message in one transaction, or to emit changedAccount
// / changedNetwork.

import type { Page } from "@playwright/test";
import {
  type AdenaMessage, type KeyPair, WarrenTxError, createRpc, feeFor, gasWantedFor, keySigner, newSessionKey, revokeMessage,
  signTx, toBase64, txHash,
} from "@warren/session-signer";

/**
 * "old": an Adena from before sessions (session messages are UNSUPPORTED_TYPE).
 * "no-pairs" is a test knob, not a known Adena: it refuses a transaction that
 * holds both a call and a session message, and takes each alone, so the
 * page's two-approval fallback runs to its end.
 */
export type AdenaMode = "approve" | "reject" | "old" | "no-pairs";

/** Adena's fee for a transaction it does not simulate, when the page passes none (common/constants/tx.constant.ts). */
export const ADENA_DEFAULT_GAS_WANTED = 2_000_000_000;
export const ADENA_DEFAULT_GAS_FEE = 100_000;

export interface AdenaCall {
  readonly method: string;
  readonly args: readonly unknown[];
}

export interface AdenaContract {
  readonly messages: readonly AdenaMessage[];
  readonly memo: string;
  readonly networkInfo: { chainId: string; rpcUrl: string } | null;
  /** the gas and fee (ugnot) the page passed with the request; null when it passed none */
  readonly gasWanted: number | null;
  readonly gasFee: number | null;
  /** the type Adena answered with */
  readonly answer: string;
  /** the data it answered with */
  readonly data: unknown;
  /** the tx it broadcast (lower-case hex hash, as Adena reports it), if any */
  readonly hash: string | null;
  /** what the wallet signed, when it got that far; `simulated` is false for the static fee of a session-only transaction */
  readonly signed: { readonly gasWanted: bigint; readonly feeUgnot: bigint; readonly simulated: boolean } | null;
  /** why the wallet's own simulation failed (the real window shows it; the page only hears TRANSACTION_REJECTED) */
  readonly simulationError: string | null;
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
  /**
   * Networks Adena knows before the page asks (default mainnet and Onyx, so
   * the page takes its AddNetwork path for the local chain; the real Adena
   * knows "dev" too). Each is known at Adena's own built-in endpoint
   * (resources/chains/chains.json), which is never Warren's: with "dev"
   * listed, the page meets what every Adena user meets on Onyx and mainnet,
   * a wallet whose endpoint for the chain differs from the page's.
   */
  readonly knows?: readonly string[];
  readonly key?: KeyPair;
  /**
   * GetAccount reports the public key the chain holds for the account, as
   * Adena does (it reads the account from the chain): none for an account
   * that has never signed. Default false: this key's own, as for an account
   * that has signed before.
   */
  readonly keyFromChain?: boolean;
}

type Resp = { code: number; status: "success" | "failure"; type: string; message: string; data: unknown };

const ok = (type: string, message: string, data: unknown = {}): Resp => ({ code: 0, status: "success", type, message, data });
const fail = (code: number, type: string, message: string, data: unknown = {}): Resp => ({ code, status: "failure", type, message, data });

/** Adena's built-in endpoints (v1.24.0 resources/chains/chains.json). */
const ADENA_RPC: ReadonlyMap<string, string> = new Map([
  ["gnoland-1", "https://rpc.onbloc.xyz:443"],
  ["onyx-1", "https://onyx.rpc.onbloc.xyz"],
  ["dev", "http://127.0.0.1:26657"],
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
      case "/vm.m_addpkg": {
        const p = v["package"];
        if (!str(v["creator"]) || !rec(p) || !str(p["name"]) || !str(p["path"]) || !Array.isArray(p["files"])) {
          return fail(1002, "INVALID_FORMAT", "The transaction is in an invalid format.");
        }
        break;
      }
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

const isSession = (m: AdenaMessage): boolean => m.type === "/auth.m_create_session" || m.type === "/auth.m_revoke_session";

/** A tx hash as Adena hands it to a dApp: lower-case hex (common/utils/hash-utils.ts toHexHash). */
const hexHash = (b64: string): string => Buffer.from(b64, "base64").toString("hex");

/**
 * A broadcast the chain refused at CheckTx, as Adena v1.24.0 reports it:
 * TRANSACTION_FAILED with data {hash, error: String(TM2Error), log}, where the
 * error's text is "broadcast_tx_sync failed: <@type>".
 */
function failed(type: string, log: string, hash: string): Resp {
  const error = type !== "" ? `Error: broadcast_tx_sync failed: ${type}` : "Error: broadcast_tx_sync failed";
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
  const known = new Map<string, string>((o.knows ?? ["gnoland-1", "onyx-1"]).map((c) => [c, ADENA_RPC.get(c) ?? `https://rpc.${c}.invalid`]));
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
    const pub = o.keyFromChain === true ? (a?.pubKeyB64 ?? null) : toBase64(key.pub);
    return ok("GET_ACCOUNT", "Get Account Information.", {
      status: a ? "ACTIVE" : "IN_ACTIVE",
      address: key.address,
      coins: `${(a?.ugnot ?? 0n).toString()}ugnot`,
      publicKey: pub !== null ? { "@type": "/tm.PubKeySecp256k1", value: pub } : null,
      accountNumber: a?.accountNumber ?? "0",
      sequence: a?.sequence ?? "0",
      chainId: current,
    });
  };

  interface Approval {
    readonly resp: Resp;
    readonly hash: string | null;
    readonly signed: AdenaContract["signed"];
    readonly simulationError: string | null;
  }

  /** What the approval window does once the person approves: size the fee, sign, broadcast with broadcast_tx_sync. */
  async function approve(msgs: AdenaMessage[], memo: string, page: { gasWanted: number | null; gasFee: number | null }): Promise<Approval> {
    const rejected = fail(4000, "TRANSACTION_REJECTED", "The transaction has been rejected by the user.");
    let gasWanted: bigint;
    let feeUgnot: bigint;
    const simulated = !msgs.every(isSession);
    if (simulated) {
      // Adena simulates and sizes the fee itself, whatever the page passed.
      let sim;
      try {
        sim = await local.simulate(msgs);
      } catch (e) {
        // The real window shows the error and offers nothing but to close it.
        if (e instanceof WarrenTxError) return { resp: rejected, hash: null, signed: null, simulationError: e.detail !== "" ? e.detail : e.message };
        throw e;
      }
      gasWanted = gasWantedFor(sim.gasUsed);
      feeUgnot = feeFor(gasWanted, await rpc.gasPrice()) || 1n;
    } else {
      // Session messages only: no simulation, the document's own fee is signed as it stands.
      gasWanted = BigInt(page.gasWanted || ADENA_DEFAULT_GAS_WANTED);
      feeUgnot = BigInt(page.gasFee || ADENA_DEFAULT_GAS_FEE);
    }
    const a = await rpc.account(key.address);
    // Adena signs with account number and sequence 0 for an account the chain does not know; the chain then refuses it.
    let seq = BigInt(a?.sequence ?? "0");
    if (lastSeq !== null && lastSeq >= seq) seq = lastSeq + 1n;
    const signed = { gasWanted, feeUgnot, simulated };
    const tx = signTx({ msgs, gasWanted, feeUgnot, memo }, key, { chainId: o.chainId, accountNumber: a?.accountNumber ?? "0", sequence: seq.toString() });
    const own = hexHash(txHash(tx));
    const body = await rpcCall(o.rpc, "broadcast_tx_sync", { tx: toBase64(tx) });
    // ResultBroadcastTx: {error, data, Log, hash}; older nodes nest a ResponseBase
    const r = rec(body["result"]) ? body["result"] : {};
    const base = rec(r["ResponseBase"]) ? r["ResponseBase"] : r;
    const err = base["error"] ?? base["Error"] ?? null;
    const rawLog = base["Log"] ?? base["log"];
    if (body["error"] !== undefined || err !== null) {
      const type = rec(err) && str(err["@type"]) ? err["@type"] : "";
      return { resp: failed(type, str(rawLog) ? rawLog : JSON.stringify(body["error"] ?? ""), own), hash: null, signed, simulationError: null };
    }
    const hash = str(r["hash"]) ? hexHash(r["hash"]) : own;
    lastSeq = seq;
    for (const m of msgs) {
      if (m.type === "/auth.m_create_session") mock.granted.push(Uint8Array.from(Buffer.from(m.value.session_key.value, "base64")).slice(2));
    }
    const data = { error: null, data: str(base["data"]) ? base["data"] : null, Log: str(rawLog) ? rawLog : "", hash };
    return { resp: ok("TRANSACTION_SUCCESS", "Transaction has been successfully executed.", data), hash, signed, simulationError: null };
  }

  async function doContract(params: unknown): Promise<Resp> {
    if (!connected) return fail(1000, "NOT_CONNECTED", "A connection has not been established.");
    const p = rec(params) ? params : {};
    const bad = validate(p["messages"]);
    const msgs = (Array.isArray(p["messages"]) ? p["messages"] : []) as AdenaMessage[];
    const memo = str(p["memo"]) ? p["memo"] : "";
    const ni = rec(p["networkInfo"]) && str(p["networkInfo"]["chainId"]) && str(p["networkInfo"]["rpcUrl"]) ? { chainId: p["networkInfo"]["chainId"], rpcUrl: p["networkInfo"]["rpcUrl"] } : null;
    const page = { gasWanted: typeof p["gasWanted"] === "number" ? p["gasWanted"] : null, gasFee: typeof p["gasFee"] === "number" ? p["gasFee"] : null };
    const record = (resp: Resp, done?: Approval): Resp => {
      mock.contracts.push({
        messages: msgs, memo, networkInfo: ni, ...page, answer: resp.type, data: resp.data,
        hash: done?.hash ?? null, signed: done?.signed ?? null, simulationError: done?.simulationError ?? null,
      });
      return resp;
    };
    if (bad) return record(bad);
    if (msgs.some((m) => signerOf(m) !== key.address)) return record(fail(3001, "ACCOUNT_MISMATCH", "The account does not match the caller."));
    if (mock.mode === "old" && msgs.some(isSession)) return record(fail(4005, "UNSUPPORTED_TYPE", "Adena does not support the requested transaction type."));
    if (mock.mode === "no-pairs" && msgs.some(isSession) && !msgs.every(isSession)) return record(fail(4005, "UNSUPPORTED_TYPE", "Adena does not support the requested transaction type."));
    if (mock.mode === "reject") return record(fail(4000, "TRANSACTION_REJECTED", "The transaction has been rejected by the user."));
    // The approval runs on the chain the request names (else on Adena's own network). This stand-in can sign
    // and broadcast for the local chain only, through the local endpoint, whatever endpoint was named.
    const chain = ni?.chainId ?? current;
    if (chain !== o.chainId) return record(failed("", `the approval is on ${chain}, not ${o.chainId}`, ""));
    const n = mock.grantExpiresIn;
    const signed = n === null ? msgs : await Promise.all(msgs.map(async (m): Promise<AdenaMessage> => (
      m.type === "/auth.m_create_session" ? { type: m.type, value: { ...m.value, expires_at: String((await rpc.status()).time + n) } } : m
    )));
    const done = await approve(signed, memo, page);
    return record(done.resp, done);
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
      version: "1.24.0-e2e",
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
