// Resubmitting a package (docs/design-web.md §1.3). A network that parks
// packages for review drops a byte-identical resubmission without a word,
// so when the same bytes went to the same path before, the Workshop changes
// one line it owns, a trailing "// resubmitted N", and says so. What was
// sent is remembered in this browser only: per network and path, the
// SHA-256 of each submission, the tx and when.

import type { MemFile } from "./files.ts";

const MARK = /\n*\/\/ resubmitted (\d+)\n*$/u;
const KEY = "warren.workshop.v1";

/** N of a trailing "// resubmitted N", or 0. */
export function resubmitCount(body: string): number {
  const m = MARK.exec(body);
  return m?.[1] ? Number(m[1]) : 0;
}

/** The body with its trailing "// resubmitted N" set to `n` (added when it has none). */
export function withResubmitMark(body: string, n: number): string {
  const base = body.replace(MARK, "").replace(/\n*$/u, "");
  return `${base}\n\n// resubmitted ${String(n)}\n`;
}

/** SHA-256 over the files, by name: what tells two submissions apart. */
export async function fingerprint(files: readonly MemFile[]): Promise<string> {
  const enc = new TextEncoder();
  const parts = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((f) => `${f.name}\n${String(enc.encode(f.body).length)}\n${f.body}`);
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(parts.join("\n")));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Submission {
  readonly chainId: string;
  readonly path: string;
  readonly creator: string;
  /** every submission's fingerprint, oldest first */
  readonly fingerprints: readonly string[];
  /** base64 tx hash and block of the latest */
  readonly hash: string;
  readonly height: number;
  /** Date.now() of the latest */
  readonly at: number;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function store(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // storage blocked: the Workshop still works, it only forgets
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function readAll(s: KeyValueStore | null): Record<string, Submission> {
  if (!s) return {};
  try {
    const v: unknown = JSON.parse(s.getItem(KEY) ?? "{}");
    if (!isRecord(v)) return {};
    const out: Record<string, Submission> = {};
    for (const [k, x] of Object.entries(v)) {
      if (!isRecord(x)) continue;
      const { chainId, path, creator, fingerprints, hash, height, at } = x;
      if (typeof chainId !== "string" || typeof path !== "string" || typeof creator !== "string" || typeof hash !== "string") continue;
      if (!Array.isArray(fingerprints) || !fingerprints.every((f): f is string => typeof f === "string")) continue;
      if (typeof height !== "number" || typeof at !== "number") continue;
      out[k] = { chainId, path, creator, fingerprints, hash, height, at };
    }
    return out;
  } catch {
    return {};
  }
}

const keyOf = (chainId: string, path: string): string => `${chainId} ${path}`;

/** This browser's submissions on a network, newest first. */
export function submissions(chainId: string, s: KeyValueStore | null = store()): Submission[] {
  return Object.values(readAll(s)).filter((x) => x.chainId === chainId).sort((a, b) => b.at - a.at);
}

export function submissionAt(chainId: string, path: string, s: KeyValueStore | null = store()): Submission | null {
  return readAll(s)[keyOf(chainId, path)] ?? null;
}

/** Remember a submission that landed. */
export function remember(sub: Omit<Submission, "fingerprints"> & { fingerprint: string }, s: KeyValueStore | null = store()): Submission {
  const all = readAll(s);
  const k = keyOf(sub.chainId, sub.path);
  const before = Object.hasOwn(all, k) ? all[k].fingerprints : [];
  const rec: Submission = {
    chainId: sub.chainId, path: sub.path, creator: sub.creator, hash: sub.hash, height: sub.height, at: sub.at,
    fingerprints: [...before.filter((f) => f !== sub.fingerprint), sub.fingerprint].slice(-20),
  };
  all[k] = rec;
  try {
    s?.setItem(KEY, JSON.stringify(all));
  } catch {
    // full or blocked: nothing to do
  }
  return rec;
}

export interface Prepared {
  readonly files: MemFile[];
  readonly fingerprint: string;
  /** the N written into "// resubmitted N", or null when the bytes are new already */
  readonly mark: number | null;
}

/**
 * The files to send to a path that may have had these exact bytes before:
 * unchanged when they are new, else with `main`'s "// resubmitted N" set to
 * the first N that makes them new.
 */
export async function prepare(files: readonly MemFile[], main: string, prior: Submission | null): Promise<Prepared> {
  const seen = new Set(prior?.fingerprints ?? []);
  let out = [...files];
  let fp = await fingerprint(out);
  if (!seen.has(fp)) return { files: out, fingerprint: fp, mark: null };
  const body = files.find((f) => f.name === main)?.body ?? "";
  // the first resubmission is 1 (the original is one of `seen`), then on from the mark already there
  for (let n = Math.max(resubmitCount(body), seen.size - 1) + 1; ; n++) {
    out = files.map((f) => (f.name === main ? { name: f.name, body: withResubmitMark(f.body, n) } : f));
    fp = await fingerprint(out);
    if (!seen.has(fp)) return { files: out, fingerprint: fp, mark: n };
  }
}
