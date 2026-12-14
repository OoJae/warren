// The Warren sandbox's GET /health (tools/sandbox/README.md, "What it
// exposes"): its phase, its chain id, when it is wiped next. The chain id
// changes at every start and every nightly reset, so a sandbox build reads it
// here at boot (boot.ts) and never has one built in.

export type SandboxPhase = "starting" | "up" | "resetting" | "failed";

export interface SandboxHealth {
  readonly chainId: string;
  readonly phase: SandboxPhase;
  readonly height: number | null;
  /** the next nightly wipe; null when the answer did not say */
  readonly nextReset: Date | null;
  /** the last wipe, as the sandbox wrote it (ISO); null before the first */
  readonly lastReset: string | null;
  readonly rooms: number;
  readonly listed: number;
  /** one drip, in ugnot; null when the answer did not say */
  readonly dripUgnot: bigint | null;
}

/** Why /health gave nothing a page can boot from. `bad`: it answered, but not as a sandbox does. */
export class HealthError extends Error {
  override readonly name = "HealthError";
  readonly bad: boolean;
  constructor(message: string, bad: boolean) {
    super(message);
    this.bad = bad;
  }
}

const PHASES: readonly string[] = ["starting", "up", "resetting", "failed"];
/** tm2 chain ids: short, plain. The sandbox's own are lower-case letters, digits and -. */
const CHAIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
/**
 * Chain ids of the networks real GNOT live on, or that other people run. A
 * burner made by a sandbox build signs for whatever chain id /health names,
 * so a sandbox build refuses to boot on one of these.
 */
const NOT_A_SANDBOX: ReadonlySet<string> = new Set(["gnoland-1", "onyx-1"]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);

function dateOf(v: unknown): Date | null {
  if (typeof v !== "string" || v.length > 40) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `<rpcUrl>/<route>`: the sandbox serves /health and /faucet beside its JSON-RPC. */
export function sandboxUrl(rpcUrl: string, route: "health" | "faucet"): string {
  return `${rpcUrl.replace(/\/+$/u, "")}/${route}`;
}

/** A /health answer, checked; throws HealthError (bad) on anything else. */
export function parseHealth(v: unknown): SandboxHealth {
  if (!isRecord(v)) throw new HealthError("not a JSON object", true);
  const chainId = v["chainId"];
  if (typeof chainId !== "string" || !CHAIN_ID.test(chainId)) throw new HealthError("no chain id", true);
  if (NOT_A_SANDBOX.has(chainId)) throw new HealthError(`${chainId} is not a sandbox's chain`, true);
  const phase = v["phase"];
  if (typeof phase !== "string" || !PHASES.includes(phase)) throw new HealthError("no phase", true);
  const faucet = isRecord(v["faucet"]) ? v["faucet"] : {};
  const drip = faucet["dripUgnot"];
  const lastReset = v["lastReset"];
  return {
    chainId,
    phase: phase as SandboxPhase,
    height: typeof v["height"] === "number" && Number.isSafeInteger(v["height"]) ? v["height"] : null,
    nextReset: dateOf(v["nextReset"]),
    lastReset: typeof lastReset === "string" && lastReset.length <= 40 ? lastReset : null,
    rooms: count(v["rooms"]),
    listed: count(v["listed"]),
    dripUgnot: typeof drip === "string" && /^\d{1,18}$/u.test(drip) ? BigInt(drip) : null,
  };
}

/** GET <rpcUrl>/health. Throws HealthError: `bad` false when it could not be reached. */
export async function readHealth(rpcUrl: string, fetchFn: typeof fetch = (i, o) => fetch(i, o), timeoutMs = 8_000): Promise<SandboxHealth> {
  const ctl = new AbortController();
  const timer = setTimeout(() => { ctl.abort(); }, timeoutMs);
  let body: unknown;
  try {
    const res = await fetchFn(sandboxUrl(rpcUrl, "health"), { method: "GET", cache: "no-store", signal: ctl.signal });
    if (!res.ok) throw new HealthError(`HTTP ${String(res.status)}`, false);
    body = await res.json();
  } catch (e) {
    if (e instanceof HealthError) throw e;
    // a JSON body that does not parse came from something that is not the sandbox
    if (e instanceof SyntaxError) throw new HealthError("not JSON", true);
    throw new HealthError(e instanceof Error ? e.message : "network error", false);
  } finally {
    clearTimeout(timer);
  }
  return parseHealth(body);
}
