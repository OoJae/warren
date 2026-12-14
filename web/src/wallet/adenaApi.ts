// A typed view of the Adena extension's injected API (window.adena), as
// documented at docs.adena.app/integrations and read in onbloc/adena-wallet
// v1.23.0 and v1.24.0 (inject.ts, executor.ts): every method resolves (never
// throws) with { code, status, type, message, data }. Only what Warren uses
// is typed; responses are checked at run time, never trusted.
//
// Small and dependency-free: the Play dialog uses it to tell whether Adena
// is installed before the signer chunk loads.

import type { AdenaMessage } from "@warren/session-signer/core";
import { isAddr } from "../world/validate.ts";

export interface AdenaResponse {
  readonly code: number;
  readonly status: string;
  readonly type: string;
  readonly message: string;
  readonly data?: unknown;
}

export interface AdenaDoContractParams {
  readonly messages: readonly AdenaMessage[];
  readonly memo?: string;
  /** Adena approves on this network, through this endpoint. */
  readonly networkInfo?: { readonly chainId: string; readonly rpcUrl: string };
  /** Gas and fee (ugnot) Adena signs as given, for a transaction of session messages only (see the signer's adena.ts). */
  readonly gasWanted?: number;
  readonly gasFee?: number;
}

export interface AdenaContractOptions {
  readonly withNotification?: boolean;
  readonly isVisibleResult?: boolean;
}

/** The part of window.adena Warren calls. */
export interface InjectedAdena {
  readonly version?: string;
  AddEstablish(name: string, chainIds?: string | string[]): Promise<AdenaResponse>;
  GetAccount(): Promise<AdenaResponse>;
  GetNetwork?(): Promise<AdenaResponse>;
  DoContract(params: AdenaDoContractParams, options?: AdenaContractOptions): Promise<AdenaResponse>;
  SwitchNetwork?(chainId: string): Promise<AdenaResponse>;
  AddNetwork?(network: { chainId: string; chainName: string; rpcUrl: string }): Promise<AdenaResponse>;
  On?(event: "changedAccount" | "changedNetwork", cb: (value: string) => void): unknown;
}

declare global {
  interface Window {
    adena?: unknown;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function looksLikeAdena(v: unknown): v is InjectedAdena {
  return isRecord(v) && typeof v["AddEstablish"] === "function" && typeof v["GetAccount"] === "function" && typeof v["DoContract"] === "function";
}

/** window.adena now, if it looks like Adena. */
export function injectedAdena(): InjectedAdena | null {
  if (typeof window === "undefined") return null;
  const a = window.adena;
  return looksLikeAdena(a) ? a : null;
}

export function hasAdena(): boolean {
  return injectedAdena() !== null;
}

/** Adena injects its script once the page has loaded (document_idle, v1.24.0's manifest): wait up to `waitMs` for it (§3.6). */
export async function waitForAdena(waitMs = 2000, stepMs = 100): Promise<InjectedAdena | null> {
  const until = Date.now() + waitMs;
  for (;;) {
    const a = injectedAdena();
    if (a || Date.now() >= until) return a;
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** Any value as an AdenaResponse; a malformed answer becomes an UNEXPECTED_ERROR failure. */
export function asResponse(v: unknown): AdenaResponse {
  if (!isRecord(v)) return { code: 9000, status: "failure", type: "UNEXPECTED_ERROR", message: "Adena gave no answer." };
  return {
    code: typeof v["code"] === "number" ? v["code"] : -1,
    status: typeof v["status"] === "string" ? v["status"] : "failure",
    type: typeof v["type"] === "string" ? v["type"] : "UNEXPECTED_ERROR",
    message: typeof v["message"] === "string" ? v["message"] : "",
    ...(v["data"] !== undefined ? { data: v["data"] } : {}),
  };
}

export const succeeded = (r: AdenaResponse): boolean => r.status === "success" && r.code === 0;

export interface AdenaAccount {
  readonly address: string;
  /** base64 of the raw 33-byte key, or null when Adena does not give one */
  readonly pubKeyB64: string | null;
  readonly ugnot: bigint;
  readonly chainId: string;
}

/** GetAccount's data, checked. Null when it is not an account. */
export function readAccount(r: AdenaResponse): AdenaAccount | null {
  if (!succeeded(r) || !isRecord(r.data)) return null;
  const d = r.data;
  const address = typeof d["address"] === "string" ? d["address"] : "";
  if (!isAddr(address)) return null;
  const pk = isRecord(d["publicKey"]) ? d["publicKey"]["value"] : null;
  const pubKeyB64 = typeof pk === "string" && /^[A-Za-z0-9+/]{40,64}={0,2}$/.test(pk) ? pk : null;
  const coins = typeof d["coins"] === "string" ? d["coins"] : "";
  const ugnot = /^(\d{1,30})ugnot$/.exec(coins.split(",").find((c) => c.endsWith("ugnot")) ?? "")?.[1];
  const chainId = typeof d["chainId"] === "string" ? d["chainId"] : "";
  return { address, pubKeyB64, ugnot: ugnot !== undefined ? BigInt(ugnot) : 0n, chainId };
}

export interface AdenaNetwork {
  readonly chainId: string;
  readonly rpcUrl: string;
  readonly networkName: string;
}

/** GetNetwork's data, checked. */
export function readNetwork(r: AdenaResponse): AdenaNetwork | null {
  if (!succeeded(r) || !isRecord(r.data)) return null;
  const d = r.data;
  const chainId = typeof d["chainId"] === "string" ? d["chainId"] : "";
  if (chainId === "") return null;
  return {
    chainId,
    rpcUrl: typeof d["rpcUrl"] === "string" ? d["rpcUrl"] : "",
    networkName: typeof d["networkName"] === "string" ? d["networkName"] : chainId,
  };
}
