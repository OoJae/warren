// What the Workshop asks the chain, read-only (docs/design-web.md §1.3): a
// package's status, a deployed package's files, the submission policy, and
// whether the signer may deploy to a namespace (r/sys/names) and has signed
// the contributor agreement (r/sys/cla) where the network checks those.
// Every value put into a query is validated first.

import { ReadError, type Rpc } from "../chain/rpc.ts";
import type { MemFile } from "./files.ts";
import { type PkgMeta, parsePkgMeta } from "./status.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();
const ADDR = /^g1[02-9ac-hj-np-z]{38}$/u;
const NAMESPACE = /^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/u;
const PKG = /^gno\.land\/[rp]\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/u;
const FILE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/u;

export async function pkgMeta(rpc: Rpc, path: string): Promise<PkgMeta> {
  if (!PKG.test(path)) throw new RangeError("not a package path");
  const r = await rpc.abciQuery("vm/qpkgmeta_json", enc.encode(path));
  return parsePkgMeta(dec.decode(r.data));
}

/** A live package's files (vm/qfile), tests included; [] when the chain has none at `path`. */
export async function packageFiles(rpc: Rpc, path: string, max = 24): Promise<MemFile[]> {
  if (!PKG.test(path)) throw new RangeError("not a package path");
  let list: string;
  try {
    list = dec.decode((await rpc.abciQuery("vm/qfile", enc.encode(path))).data);
  } catch (e) {
    // gnodev v1.8.1 answers vm/qfile for an absent package with InvalidPackageError ("is not available")
    if (e instanceof ReadError && (e.notDeployed || e.type === "/vm.InvalidPackageError")) return [];
    throw e;
  }
  const names = list.split("\n").map((s) => s.trim()).filter((s) => FILE.test(s)).slice(0, max);
  return Promise.all(names.map(async (name) => ({ name, body: dec.decode((await rpc.abciQuery("vm/qfile", enc.encode(`${path}/${name}`))).data) })));
}

/** params/vm:p:code_submission_policy ("inert" parks new packages for review); null when the node does not say. */
export async function submissionPolicy(rpc: Rpc): Promise<string | null> {
  try {
    const raw = dec.decode((await rpc.abciQuery("params/vm:p:code_submission_policy", new Uint8Array())).data).trim();
    if (raw === "") return null;
    const v: unknown = JSON.parse(raw);
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/** "(true bool)" → true; anything else read as false; null when the realm is not on this network (the chain then skips the check). */
async function boolEval(rpc: Rpc, expr: string): Promise<boolean | null> {
  try {
    const out = dec.decode((await rpc.abciQuery("vm/qeval", enc.encode(expr))).data).trim();
    return out === "(true bool)";
  } catch (e) {
    if (e instanceof ReadError && !e.transport) return null;
    throw e;
  }
}

/** Whether `signer` may deploy under gno.land/r/<namespace>/ (the chain's own question to r/sys/names). */
export async function mayDeployTo(rpc: Rpc, signer: string, namespace: string): Promise<boolean | null> {
  if (!ADDR.test(signer) || !NAMESPACE.test(namespace)) throw new RangeError("bad signer or namespace");
  return boolEval(rpc, `gno.land/r/sys/names.IsAuthorizedAddressForNamespace("${signer}", "${namespace}")`);
}

/** Whether `signer` has signed the contributor agreement the network asks of deployers (true when it asks none). */
export async function claSigned(rpc: Rpc, signer: string): Promise<boolean | null> {
  if (!ADDR.test(signer)) throw new RangeError("bad signer");
  return boolEval(rpc, `gno.land/r/sys/cla.HasValidSignature("${signer}")`);
}
