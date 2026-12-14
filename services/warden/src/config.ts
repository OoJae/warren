// Thresholds come from DEFAULT_THRESHOLDS, overridden by a JSON file
// (--config), each key optional:
//
//   { "siphon": { "minUgnot": 100000 },
//     "gasBomb": { "factor": 3, "minGas": 30000000, "minTxs": 2, "norm": 9000000 },
//     "panics": { "minPanics": 3, "minRate": 0.25 },
//     "demonstrations": ["gno.land/r/nym-warren001/checks/v1"],
//     "stateless": { "minCommands": 5 },
//     "evidence": 8 }
//
// demonstrations replaces the default list; [] drops it.

import { readFile } from "node:fs/promises";
import { DEFAULT_THRESHOLDS, type Thresholds } from "./analyze.ts";

function num(v: unknown, path: string): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`config: ${path} must be a number >= 0`);
  return v;
}

function paths(v: unknown, path: string): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || !v.every((p): p is string => typeof p === "string" && /^gno\.land\/r\/[a-z0-9_./-]+$/.test(p))) {
    throw new Error(`config: ${path} must be a list of realm paths (gno.land/r/...)`);
  }
  return [...v];
}

function obj(v: unknown, path: string): Record<string, unknown> {
  if (v === undefined) return {};
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error(`config: ${path} must be an object`);
  return v as Record<string, unknown>;
}

const KNOWN: Record<string, readonly string[]> = {
  siphon: ["minUgnot"],
  gasBomb: ["factor", "minGas", "minTxs", "norm"],
  panics: ["minPanics", "minRate"],
  stateless: ["minCommands"],
};

/** Merge an override (parsed JSON) onto the defaults, refusing unknown keys and bad values. */
export function mergeThresholds(raw: unknown, base: Thresholds = DEFAULT_THRESHOLDS): Thresholds {
  const o = obj(raw, "thresholds");
  for (const k of Object.keys(o)) {
    if (k === "evidence" || k === "demonstrations" || k === "$schema" || k === "comment") continue;
    const keys = KNOWN[k];
    if (keys === undefined) throw new Error(`config: unknown key "${k}"`);
    for (const kk of Object.keys(obj(o[k], k))) if (!keys.includes(kk)) throw new Error(`config: unknown key "${k}.${kk}"`);
  }
  const s = obj(o["siphon"], "siphon");
  const g = obj(o["gasBomb"], "gasBomb");
  const p = obj(o["panics"], "panics");
  const st = obj(o["stateless"], "stateless");
  const norm = num(g["norm"], "gasBomb.norm") ?? base.gasBomb.norm;
  return {
    siphon: { minUgnot: num(s["minUgnot"], "siphon.minUgnot") ?? base.siphon.minUgnot },
    gasBomb: {
      factor: num(g["factor"], "gasBomb.factor") ?? base.gasBomb.factor,
      minGas: num(g["minGas"], "gasBomb.minGas") ?? base.gasBomb.minGas,
      minTxs: num(g["minTxs"], "gasBomb.minTxs") ?? base.gasBomb.minTxs,
      ...(norm !== undefined ? { norm } : {}),
    },
    panics: {
      minPanics: num(p["minPanics"], "panics.minPanics") ?? base.panics.minPanics,
      minRate: num(p["minRate"], "panics.minRate") ?? base.panics.minRate,
    },
    demonstrations: paths(o["demonstrations"], "demonstrations") ?? base.demonstrations,
    stateless: { minCommands: num(st["minCommands"], "stateless.minCommands") ?? base.stateless.minCommands },
    evidence: num(o["evidence"], "evidence") ?? base.evidence,
  };
}

export async function loadThresholds(file: string | undefined): Promise<Thresholds> {
  if (file === undefined) return DEFAULT_THRESHOLDS;
  return mergeThresholds(JSON.parse(await readFile(file, "utf8")) as unknown);
}
