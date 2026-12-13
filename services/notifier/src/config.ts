// The notifier's configuration, JSON or YAML (by extension: .yaml/.yml is
// YAML, anything else JSON). See README.md and the examples/ folder.
//
// A value written "env:NAME" is read from the environment, so webhook URLs
// and tokens need not sit in the file.

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isWorldEventType, type WorldEventType } from "@warren/feed";
import { parse as parseYaml } from "yaml";

export type SinkConfig =
  | { readonly type: "stdout" }
  | { readonly type: "discord"; readonly url: string; readonly username?: string }
  | { readonly type: "webhook"; readonly url: string; readonly headers?: Readonly<Record<string, string>> };

export interface Subscription {
  readonly name: string;
  /** rooms by path or slug; empty with no owners means every room */
  readonly rooms: readonly string[];
  /** rooms owned by these accounts */
  readonly owners: readonly string[];
  readonly events: readonly WorldEventType[];
  readonly sinks: readonly string[];
  /** Enter: only a player's first visit to the room (since the notifier began watching); default true */
  readonly firstVisitOnly: boolean;
  /** also tell the owners in `owners` about what they signed themselves; default false */
  readonly includeOwn: boolean;
}

export interface Config {
  readonly network?: string;
  readonly rpc?: string;
  readonly indexer?: string;
  readonly gnoweb?: string;
  readonly chainId?: string;
  readonly world?: string;
  /** the state file: cursor, what was delivered, what waits for a retry */
  readonly state: string;
  /** where a first run starts: "latest" (only what happens from now on) or a height */
  readonly start: "latest" | number;
  readonly pollSeconds: number;
  readonly sinks: Readonly<Record<string, SinkConfig>>;
  readonly subscriptions: readonly Subscription[];
}

const ADDR = /^g1[02-9ac-hj-np-z]{38}$/;

function fail(msg: string): never {
  throw new Error(`config: ${msg}`);
}

function env(v: unknown, where: string, envs: NodeJS.ProcessEnv): string {
  if (typeof v !== "string" || v === "") fail(`${where} must be a non-empty string`);
  if (!v.startsWith("env:")) return v;
  const name = v.slice(4);
  const got = envs[name];
  if (got === undefined || got === "") fail(`${where} reads the environment variable ${name}, which is not set`);
  return got;
}

function optStr(v: unknown, where: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") fail(`${where} must be a string`);
  return v;
}

function list(v: unknown, where: string): string[] {
  if (v === undefined || v === null) return [];
  const xs = Array.isArray(v) ? (v as unknown[]) : [v];
  return xs.map((x, i) => {
    if (typeof x !== "string" || x === "") fail(`${where}[${String(i)}] must be a non-empty string`);
    return x;
  });
}

function httpUrl(u: string, where: string): string {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    fail(`${where} is not a URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") fail(`${where} must be http(s)`);
  return u;
}

/** Validate a parsed config. `base` resolves a relative state path; `envs` serves "env:" values. */
export function parseConfig(raw: unknown, base = ".", envs: NodeJS.ProcessEnv = process.env): Config {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) fail("the file must hold an object");
  const o = raw as Record<string, unknown>;
  const known = ["network", "rpc", "indexer", "gnoweb", "chainId", "world", "state", "start", "pollSeconds", "sinks", "subscriptions"];
  for (const k of Object.keys(o)) if (!known.includes(k)) fail(`unknown key "${k}"`);

  const sinksRaw: unknown = o["sinks"] ?? { stdout: { type: "stdout" } };
  if (typeof sinksRaw !== "object" || sinksRaw === null || Array.isArray(sinksRaw)) fail("sinks must be an object of named sinks");
  const sinks: Record<string, SinkConfig> = {};
  for (const [name, v] of Object.entries(sinksRaw as Record<string, unknown>)) {
    const s = (v ?? {}) as Record<string, unknown>;
    const where = `sinks.${name}`;
    switch (s["type"]) {
      case "stdout":
        sinks[name] = { type: "stdout" };
        break;
      case "discord": {
        const username = optStr(s["username"], `${where}.username`);
        sinks[name] = { type: "discord", url: httpUrl(env(s["url"], `${where}.url`, envs), `${where}.url`), ...(username !== undefined ? { username } : {}) };
        break;
      }
      case "webhook": {
        const h: unknown = s["headers"] ?? {};
        if (typeof h !== "object" || h === null || Array.isArray(h)) fail(`${where}.headers must be an object`);
        const headers: Record<string, string> = {};
        for (const [k, hv] of Object.entries(h as Record<string, unknown>)) headers[k] = env(hv, `${where}.headers.${k}`, envs);
        sinks[name] = { type: "webhook", url: httpUrl(env(s["url"], `${where}.url`, envs), `${where}.url`), headers };
        break;
      }
      default:
        fail(`${where}.type must be stdout, discord or webhook`);
    }
  }

  const subsRaw = o["subscriptions"];
  if (!Array.isArray(subsRaw) || subsRaw.length === 0) fail("subscriptions must be a non-empty list");
  const subscriptions = (subsRaw as unknown[]).map((v, i): Subscription => {
    const where = `subscriptions[${String(i)}]`;
    if (v === null || typeof v !== "object" || Array.isArray(v)) fail(`${where} must be an object`);
    const s = v as Record<string, unknown>;
    for (const k of Object.keys(s)) {
      if (!["name", "rooms", "owners", "events", "sink", "sinks", "firstVisitOnly", "includeOwn"].includes(k)) fail(`${where}: unknown key "${k}"`);
    }
    const events = list(s["events"], `${where}.events`);
    if (events.length === 0) fail(`${where}.events must name at least one event`);
    for (const e of events) if (!isWorldEventType(e)) fail(`${where}.events: "${e}" is not a world event`);
    const owners = list(s["owners"], `${where}.owners`);
    for (const a of owners) if (!ADDR.test(a)) fail(`${where}.owners: "${a}" is not an address`);
    const sinkNames = [...list(s["sink"], `${where}.sink`), ...list(s["sinks"], `${where}.sinks`)];
    if (sinkNames.length === 0) fail(`${where} needs a sink`);
    for (const n of sinkNames) if (!Object.hasOwn(sinks, n)) fail(`${where}: no sink named "${n}"`);
    const bool = (k: string, d: boolean): boolean => {
      const b = s[k];
      if (b === undefined) return d;
      if (typeof b !== "boolean") fail(`${where}.${k} must be true or false`);
      return b;
    };
    return {
      name: optStr(s["name"], `${where}.name`) ?? `subscription ${String(i + 1)}`,
      rooms: list(s["rooms"], `${where}.rooms`),
      owners,
      events: events as WorldEventType[],
      sinks: sinkNames,
      firstVisitOnly: bool("firstVisitOnly", true),
      includeOwn: bool("includeOwn", false),
    };
  });

  const startRaw: unknown = o["start"] ?? "latest";
  if (startRaw !== "latest" && !(typeof startRaw === "number" && Number.isInteger(startRaw) && startRaw >= 1)) fail(`start must be "latest" or a height`);
  const start: Config["start"] = startRaw;
  const poll = o["pollSeconds"] ?? 5;
  if (typeof poll !== "number" || !(poll >= 1)) fail("pollSeconds must be a number >= 1");

  const str = (k: string): Record<string, string> => {
    const v = optStr(o[k], k);
    return v === undefined ? {} : { [k]: v };
  };
  return {
    ...str("network"),
    ...str("rpc"),
    ...str("indexer"),
    ...str("gnoweb"),
    ...str("chainId"),
    ...str("world"),
    state: resolve(base, optStr(o["state"], "state") ?? "notifier-state.json"),
    start,
    pollSeconds: poll,
    sinks,
    subscriptions,
  };
}

export async function loadConfig(file: string, envs: NodeJS.ProcessEnv = process.env): Promise<Config> {
  const text = await readFile(file, "utf8");
  const raw: unknown = /\.ya?ml$/i.test(file) ? parseYaml(text) : JSON.parse(text);
  return parseConfig(raw, dirname(resolve(file)), envs);
}
