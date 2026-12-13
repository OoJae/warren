// The room lint on a deployed room (docs/design-web.md §5.7): its files
// read from the chain (vm/qfile), checked as the Workshop checks a draft,
// with the room's owner as the signer. Loaded only when a room page asks.

import type { Rpc } from "../chain/rpc.ts";
import { type LintReport, lintRoom } from "./lint.ts";
import { packageFiles } from "./remote.ts";

export interface CodeCheck {
  /** null: the chain has no files at the room's path (not a package, or not live) */
  readonly report: LintReport | null;
  readonly files: number;
}

export async function checkRoom(rpc: Rpc, path: string, owner: string): Promise<CodeCheck> {
  const files = await packageFiles(rpc, path);
  if (files.length === 0) return { report: null, files: 0 };
  return { report: lintRoom(files, { path, signer: owner, deployed: true }), files: files.length };
}
