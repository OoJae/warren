// A room's package as the Workshop sends it (docs/design-web.md §1.3): the
// path, gnomod.toml and the room's one .gno file, with the Scene literal the
// sketcher edits in place. The rules quoted here are the chain's own
// (gno v1.8.1: gnovm/pkg/gnolang/mempackage.go, gno.land/pkg/sdk/vm).

import { WORLD_PATH } from "../config/networks.ts";
import { at, tokenize } from "./gosrc.ts";

export const KIT_PATH = "gno.land/p/nym-warren001/kit/v1";
export const TEMPLATES_PATH = "gno.land/p/nym-warren001/templates/v1";
export { WORLD_PATH };

/** Re_name: a path element starts with a letter; _ or - only between letters and digits. */
const SEGMENT = /^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/u;
/** rePkgName: a package name, at least two characters. */
const PKG_NAME = /^[a-z][a-z0-9_]+$/u;
const VERSION = /^v(?:0|[1-9]\d*)$/u;
const ADDRESS = /^g1[02-9ac-hj-np-z]{38}$/u;

export interface MemFile {
  readonly name: string;
  readonly body: string;
}

export interface RoomPath {
  readonly namespace: string;
  /** the element the package is named after */
  readonly name: string;
  /** "v1", or "" for an unversioned path */
  readonly version: string;
}

/** gno.land/r/<namespace>/<name>/v<version>. */
export function roomPath(namespace: string, name: string, version = 1): string {
  return `gno.land/r/${namespace}/${name}/v${String(version)}`;
}

/** The parts of a realm path, or null when it is not gno.land/r/<ns>/…. */
export function splitRoomPath(path: string): RoomPath | null {
  const m = /^gno\.land\/r\/([^/]+)\/(.+)$/u.exec(path);
  if (!m?.[1] || !m[2]) return null;
  const rest = m[2].split("/");
  const last = rest[rest.length - 1] ?? "";
  const versioned = VERSION.test(last) && rest.length > 1;
  return { namespace: m[1], name: versioned ? rest[rest.length - 2] ?? "" : last, version: versioned ? last : "" };
}

/** The package name the chain requires at `path` (LastPathElement: v1, v2… skipped). */
export function packageName(path: string): string {
  return splitRoomPath(path)?.name ?? "";
}

export const isAddressNamespace = (ns: string): boolean => ADDRESS.test(ns);

/** Why the chain or the world would refuse `path` for a room, or "". */
export function pathProblem(path: string): string {
  if (!path.startsWith("gno.land/r/")) return "a room is a realm: its path starts with gno.land/r/";
  if (path.length > 256) return "the path is longer than 256 characters";
  const parts = path.slice("gno.land/r/".length).split("/");
  if (parts.length < 2) return "the path needs a namespace and a name: gno.land/r/<namespace>/<name>/v1";
  for (const p of parts) {
    if (!SEGMENT.test(p)) return `"${p}" is not a path element: lower-case letters and digits, starting with a letter; _ or - only between them`;
  }
  const last = parts[parts.length - 1] ?? "";
  const prev = parts[parts.length - 2] ?? "";
  if (VERSION.test(last) && VERSION.test(prev)) return "the path ends in two versions";
  if (last.endsWith("_test")) return "a path may not end in _test";
  const name = packageName(path);
  if (!PKG_NAME.test(name)) return `the package would be named "${name}": a package name is two or more of a-z, 0-9 and _, starting with a letter (no -)`;
  if (path.includes("#")) return "a room may not be a sub-realm";
  return "";
}

/**
 * Why the sandbox would refuse `path` from `signer`, or "": its proxy takes a
 * deploy only under the signer's own address (gno.land/r/<address>/…), since
 * it has no name registry to say who owns a name. Nothing to say before a key
 * is connected (signer null).
 */
export function ownAddressProblem(path: string, signer: string | null): string {
  if (signer === null) return "";
  const ns = splitRoomPath(path)?.namespace ?? "";
  return ns === signer ? "" : `on the sandbox a room goes under your own address: gno.land/r/${signer}/…`;
}

/** gnomod.toml as the Workshop writes it: the module and the current gno version, nothing else. */
export function modFile(path: string): string {
  return `module = "${path}"\ngno = "0.9"\n`;
}

/** The files of a one-file room. */
export function packageFiles(path: string, source: string): MemFile[] {
  return [{ name: "gnomod.toml", body: modFile(path) }, { name: `${packageName(path) || "room"}.gno`, body: source }];
}

/** Bytes of the package's non-test .gno source (deploy.sh's deposit floor counts these). */
export function sourceBytes(files: readonly MemFile[]): number {
  const enc = new TextEncoder();
  return files
    .filter((f) => f.name.endsWith(".gno") && !f.name.endsWith("_test.gno") && !f.name.endsWith("_filetest.gno"))
    .reduce((n, f) => n + enc.encode(f.body).length, 0);
}

export interface SceneLiteral {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

/** The Scene: "…" literal in a source, when it is a single literal the sketcher can edit. */
export function sceneOf(source: string): SceneLiteral | null {
  const toks = tokenize(source);
  for (let i = 0; i + 2 < toks.length; i++) {
    const [a, b, c, d] = [at(toks, i), at(toks, i + 1), at(toks, i + 2), at(toks, i + 3)];
    if (a?.k === "ident" && a.text === "Scene" && b?.text === ":" && c?.k === "str" && (d?.text === "," || d?.text === "}" || d?.text === ";")) {
      return { value: c.value, start: c.pos, end: c.pos + c.text.length };
    }
  }
  return null;
}

/** The source with its Scene literal replaced (unchanged when it has none). */
export function withScene(source: string, scene: string): string {
  const at = sceneOf(source);
  if (!at) return source;
  return source.slice(0, at.start) + JSON.stringify(scene) + source.slice(at.end);
}

/** The source with its package clause renamed. */
export function withPackage(source: string, name: string): string {
  return source.replace(/^package\s+[A-Za-z_]\w*/mu, `package ${name}`);
}
