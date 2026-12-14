// The Workshop's room lint (web/src/build/lint.ts), run on a deployed room
// the way the web client's room page runs it (web/src/build/check.ts): the
// room's files read from the chain with vm/qfile, the owner as the signer.
// The web client's modules are loaded as they are, unchanged; the one thing
// done to them is that `import.meta.env`, which Vite fills in and Node does
// not, reads as an empty object (web/src/config/networks.ts then picks its
// default network, which the lint never uses).

import { registerHooks } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export interface LintResult {
  readonly errors: number;
  readonly warnings: number;
  /** the error findings' messages */
  readonly problems: readonly string[];
}

/** Lints the room at `path` (owned by `owner`) on the node at `rpc`; null when the node has no files there. */
export type RoomLint = (rpc: string, path: string, owner: string) => Promise<LintResult | null>;

interface Finding { readonly severity: string; readonly message: string; readonly file: string; readonly line: number }
interface CheckModule {
  checkRoom(rpc: unknown, path: string, owner: string): Promise<{ report: { findings: readonly Finding[]; errors: number; warnings: number } | null }>;
}
interface RpcModule {
  createRpc(url: string): unknown;
}

let hooked = false;

function hook(webSrc: string): void {
  if (hooked) return;
  hooked = true;
  registerHooks({
    load(url, context, nextLoad) {
      const r = nextLoad(url, context);
      if (!url.startsWith(webSrc) || r.source === undefined) return r;
      const src = typeof r.source === "string" ? r.source : Buffer.from(r.source as Uint8Array).toString("utf8");
      return { ...r, source: src.replaceAll("import.meta.env", "({})") };
    },
  });
}

/** The lint, from the repository at `repoRoot`. */
export async function loadRoomLint(repoRoot: string): Promise<RoomLint> {
  const webSrc = pathToFileURL(join(repoRoot, "web/src")).href + "/";
  hook(webSrc);
  const check = (await import(join(repoRoot, "web/src/build/check.ts"))) as CheckModule;
  const rpcMod = (await import(join(repoRoot, "web/src/chain/rpc.ts"))) as RpcModule;
  return async (rpc, path, owner) => {
    const { report } = await check.checkRoom(rpcMod.createRpc(rpc), path, owner);
    if (report === null) return null;
    return {
      errors: report.errors,
      warnings: report.warnings,
      problems: report.findings.filter((f) => f.severity === "error").map((f) => `${f.file}${f.line > 0 ? `:${String(f.line)}` : ""}: ${f.message}`),
    };
  };
}
