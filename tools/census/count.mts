// The counting half of the census: pure functions over transactions already
// fetched, so that the rules can be tested without a network (count.test.mts).
//
// What counts, as the retention prize words it: "transactions that directly
// call your realm, not cross-realm calls from another realm". So a
// transaction counts when one of its messages is a MsgCall whose pkg_path is
// one of the project's realms, the transaction succeeded, and its caller is
// not left out. A call a session key signs carries the main account as its
// caller, so a player's session play counts as that player.
//
// Left out: every address in team-addresses.json, and every address that
// declared itself an AI resident on chain (a successful DeclareResident call
// to a Warren world). Team-funded wallets do not count toward usage, and a
// declared AI is not a person.

/** One MsgCall of a transaction. */
export interface Call {
  readonly caller: string;
  readonly pkgPath: string;
  readonly func: string;
}

/** A transaction with at least one MsgCall into the scope. */
export interface CallTx {
  readonly hash: string;
  readonly height: number;
  readonly index: number;
  readonly success: boolean;
  /** the transaction's memo, when the indexer gave it */
  readonly memo?: string;
  /** the transaction's MsgCalls into the scope (other messages are not kept) */
  readonly calls: readonly Call[];
}

/** tools/census/team-addresses.json */
export interface TeamFile {
  readonly addresses: readonly { readonly address: string; readonly role: string }[];
  readonly declaredAI: readonly { readonly address: string; readonly note: string }[];
}

export interface Tally {
  /** successful transactions */
  transactions: number;
  uniqueAddresses: number;
}

export interface Census {
  readonly everyone: Tally & { failedTransactions: number };
  readonly counted: Tally & {
    /** distinct counted callers per calendar month (UTC), "2026-12" */
    readonly monthlyActiveAddresses: Record<string, number>;
    readonly transactionsByMonth: Record<string, number>;
    /** distinct counted callers in the 30 days that end at the latest block */
    readonly activeLast30Days: number;
  };
  readonly perRealm: Record<string, { everyone: Tally; counted: Tally }>;
  readonly excluded: readonly { address: string; why: string; transactions: number }[];
}

/** Is a world path: DeclareResident only means something there. */
function isWorld(path: string): boolean {
  return /\/world\/v[0-9]+$/.test(path);
}

/**
 * The memo every transaction a guest pass pool account signs carries
 * (services/guestpass/src/codes.ts, GUEST_MEMO). The pool is team-funded, so
 * its accounts are left out even if team-addresses.json has not caught up.
 */
export const GUEST_MEMO = "warren guest pass (team-funded)";

/**
 * The addresses left out, with why: the team file's addresses and declared
 * AI, then every caller of a successful DeclareResident on a world, then
 * every signer of a transaction with the guest pass memo (failed or not).
 */
export function exclusions(team: TeamFile, txs: readonly CallTx[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of team.addresses) out.set(a.address, `team: ${a.role}`);
  for (const a of team.declaredAI) if (!out.has(a.address)) out.set(a.address, `declared AI: ${a.note}`);
  for (const tx of txs) {
    if (!tx.success) continue;
    for (const c of tx.calls) {
      if (c.func === "DeclareResident" && isWorld(c.pkgPath) && !out.has(c.caller)) {
        out.set(c.caller, `declared AI on chain (DeclareResident at height ${String(tx.height)})`);
      }
    }
  }
  for (const tx of txs) {
    if (tx.memo?.trim() !== GUEST_MEMO) continue;
    for (const c of tx.calls) {
      if (!out.has(c.caller)) out.set(c.caller, `guest pass pool: memo "${GUEST_MEMO}" at height ${String(tx.height)}`);
    }
  }
  return out;
}

const DAY_MS = 86_400_000;

/**
 * Counts txs. times maps each height to its block time (ISO 8601, UTC);
 * latestTime is the time of the latest block indexed, which ends the 30-day
 * window.
 */
export function count(txs: readonly CallTx[], times: ReadonlyMap<number, string>, excluded: ReadonlyMap<string, string>, latestTime: string): Census {
  const everyone = new Set<string>();
  const counted = new Set<string>();
  let all = 0;
  let failed = 0;
  let countedTxs = 0;
  const months = new Map<string, Set<string>>();
  const monthTxs = new Map<string, number>();
  const recent = new Set<string>();
  const since = Date.parse(latestTime) - 30 * DAY_MS;
  const realms = new Map<string, { all: number; allAddrs: Set<string>; counted: number; countedAddrs: Set<string> }>();
  const byExcluded = new Map<string, number>();

  for (const tx of txs) {
    if (tx.calls.length === 0) continue;
    if (!tx.success) {
      failed++;
      continue;
    }
    all++;
    const callers = new Set(tx.calls.map((c) => c.caller));
    for (const a of callers) everyone.add(a);
    const kept = [...callers].filter((a) => !excluded.has(a));
    for (const a of callers) if (excluded.has(a)) byExcluded.set(a, (byExcluded.get(a) ?? 0) + 1);
    // Per realm: a transaction counts once for each realm it calls.
    for (const path of new Set(tx.calls.map((c) => c.pkgPath))) {
      let r = realms.get(path);
      if (r === undefined) {
        r = { all: 0, allAddrs: new Set(), counted: 0, countedAddrs: new Set() };
        realms.set(path, r);
      }
      const here = tx.calls.filter((c) => c.pkgPath === path).map((c) => c.caller);
      r.all++;
      for (const a of here) r.allAddrs.add(a);
      const keptHere = here.filter((a) => !excluded.has(a));
      if (keptHere.length > 0) {
        r.counted++;
        for (const a of keptHere) r.countedAddrs.add(a);
      }
    }
    if (kept.length === 0) continue;
    countedTxs++;
    for (const a of kept) counted.add(a);
    const t = times.get(tx.height);
    if (t === undefined) throw new Error(`no block time for height ${String(tx.height)}`);
    const month = t.slice(0, 7);
    let m = months.get(month);
    if (m === undefined) {
      m = new Set();
      months.set(month, m);
    }
    for (const a of kept) m.add(a);
    monthTxs.set(month, (monthTxs.get(month) ?? 0) + 1);
    if (Date.parse(t) > since) for (const a of kept) recent.add(a);
  }

  const sortedKeys = <V,>(m: ReadonlyMap<string, V>): string[] => [...m.keys()].sort();
  return {
    everyone: { transactions: all, uniqueAddresses: everyone.size, failedTransactions: failed },
    counted: {
      transactions: countedTxs,
      uniqueAddresses: counted.size,
      monthlyActiveAddresses: Object.fromEntries(sortedKeys(months).map((k) => [k, months.get(k)?.size ?? 0])),
      transactionsByMonth: Object.fromEntries(sortedKeys(monthTxs).map((k) => [k, monthTxs.get(k) ?? 0])),
      activeLast30Days: recent.size,
    },
    perRealm: Object.fromEntries(
      sortedKeys(realms).map((k) => {
        const r = realms.get(k);
        return [
          k,
          {
            everyone: { transactions: r?.all ?? 0, uniqueAddresses: r?.allAddrs.size ?? 0 },
            counted: { transactions: r?.counted ?? 0, uniqueAddresses: r?.countedAddrs.size ?? 0 },
          },
        ];
      }),
    ),
    excluded: [...excluded].map(([address, why]) => ({ address, why, transactions: byExcluded.get(address) ?? 0 })),
  };
}

// --- Packages: releases and importers --------------------------------------
//
// A release is a package path under the project's namespace (gno.land/p/<ns>/
// or gno.land/r/<ns>/) that went live: on a chain with the inert package
// policy (Onyx, mainnet) when a MsgEnablePackage names it, and on a chain
// without one when its MsgAddPackage succeeds. The feasibility tests under
// <ns>/spike/ are not releases. An importer is a package outside the
// namespace whose .gno files import a path in it: another project building
// on this one.

/** A MsgAddPackage that succeeded. files is kept only where it is needed (importers). */
export interface Deploy {
  readonly path: string;
  readonly creator: string;
  readonly height: number;
  readonly files?: readonly { readonly name: string; readonly body: string }[];
}

/** A MsgEnablePackage that succeeded. */
export interface Enable {
  readonly path: string;
  readonly height: number;
}

export function inNamespace(path: string, ns: string): boolean {
  return path.startsWith(`gno.land/p/${ns}/`) || path.startsWith(`gno.land/r/${ns}/`);
}

function isSpike(path: string, ns: string): boolean {
  return /^gno\.land\/[pr]\/[^/]+\/spike(\/|$)/.test(path) && inNamespace(path, ns);
}

/**
 * The namespace's package paths a .gno file imports: each import spec, at
 * the start of a line or after "import", with an optional name, "." or "_".
 * It reads text, not syntax, so a raw string that starts a line with such a
 * spec would count too: check what it finds by hand.
 */
export function namespaceImports(body: string, ns: string): string[] {
  const quoted = ns.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(String.raw`^[ \t]*(?:import[ \t]+)?(?:[A-Za-z_][A-Za-z0-9_]*[ \t]+|[._][ \t]+)?"(gno\.land/[pr]/${quoted}/[^"\s]+)"`, "gm");
  const out = new Set<string>();
  for (const m of body.matchAll(re)) out.add(m[1]!);
  return [...out].sort();
}

export interface Release {
  readonly path: string;
  readonly creator: string;
  readonly deployHeight: number;
  /** the enable's height, or the deploy's on a chain that logged no enable at all; null while parked */
  readonly liveHeight: number | null;
  readonly spike: boolean;
}

/**
 * The namespace's packages: the first successful deploy of each path, and
 * when it went live. byMonth counts, per calendar month (UTC), the paths
 * that went live then, spikes left out.
 */
export function releases(
  deploys: readonly Deploy[],
  enables: readonly Enable[],
  times: ReadonlyMap<number, string>,
  ns: string,
): { packages: Release[]; byMonth: Record<string, number> } {
  const inert = enables.length > 0;
  const enabledAt = new Map<string, number>();
  for (const e of enables) if (inNamespace(e.path, ns) && !enabledAt.has(e.path)) enabledAt.set(e.path, e.height);
  const seen = new Set<string>();
  const packages: Release[] = [];
  for (const d of [...deploys].sort((a, b) => a.height - b.height)) {
    if (!inNamespace(d.path, ns) || seen.has(d.path)) continue;
    seen.add(d.path);
    const live = inert ? (enabledAt.get(d.path) ?? null) : d.height;
    packages.push({ path: d.path, creator: d.creator, deployHeight: d.height, liveHeight: live, spike: isSpike(d.path, ns) });
  }
  const byMonth = new Map<string, number>();
  for (const p of packages) {
    if (p.spike || p.liveHeight === null) continue;
    const t = times.get(p.liveHeight);
    if (t === undefined) throw new Error(`no block time for height ${String(p.liveHeight)}`);
    byMonth.set(t.slice(0, 7), (byMonth.get(t.slice(0, 7)) ?? 0) + 1);
  }
  return { packages, byMonth: Object.fromEntries([...byMonth.keys()].sort().map((k) => [k, byMonth.get(k) ?? 0])) };
}

export interface Importer {
  readonly path: string;
  readonly creator: string;
  readonly height: number;
  readonly imports: readonly string[];
  /** the creator is in the team file */
  readonly team: boolean;
}

/** The deploys outside the namespace whose .gno files import a path in it. */
export function importers(deploys: readonly Deploy[], ns: string, team: TeamFile): Importer[] {
  const teamAddrs = new Set(team.addresses.map((a) => a.address));
  const out: Importer[] = [];
  for (const d of deploys) {
    if (inNamespace(d.path, ns)) continue;
    const imports = new Set<string>();
    for (const f of d.files ?? []) if (f.name.endsWith(".gno")) for (const p of namespaceImports(f.body, ns)) imports.add(p);
    if (imports.size > 0) out.push({ path: d.path, creator: d.creator, height: d.height, imports: [...imports].sort(), team: teamAddrs.has(d.creator) });
  }
  return out;
}

/** Checks the team file's shape; throws with the first problem. */
export function checkTeamFile(v: unknown): TeamFile {
  const bech = /^g1[02-9ac-hj-np-z]{38}$/;
  const o = v as Partial<TeamFile> | null;
  if (o === null || typeof o !== "object" || !Array.isArray(o.addresses) || !Array.isArray(o.declaredAI)) {
    throw new Error("team file: want { addresses: [...], declaredAI: [...] }");
  }
  for (const a of [...o.addresses, ...o.declaredAI]) {
    if (typeof a?.address !== "string" || !bech.test(a.address)) throw new Error(`team file: ${JSON.stringify(a)} is not a lower-case g1 address`);
  }
  return o as TeamFile;
}
