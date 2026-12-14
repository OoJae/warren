// The humans-and-AI table: every player in the world, split into those who
// declared themselves an AI resident (DeclareResident) and those who did
// not, with their commands and solves. Read only: the world's players page
// (Render "players", 50 a page, an `AI` badge for each declared resident)
// and PlayerJSON for each player, plus the world's own events (Join,
// Resident, Solved) and its Do transactions from services/feed: a
// tx-indexer on Onyx and mainnet, the blocks over RPC on a local chain.
//
// The second group is called "undeclared", not "human": nothing on chain
// proves that an account is a person, and a bot that never declared itself
// sits there too. The first group is only what each player said about
// itself. Counts rest on accounts, and one person can hold many.

import { signer, sourceFor, worldEvents, type Network as FeedNetwork, type Source } from "@warren/feed";

import type { Network } from "./config.ts";
import { PLAYERS_PAGE, slugOfPath, type PlayerView, type WorldReader } from "./reads.ts";

export type Group = "declared AI" | "undeclared";

export interface CensusRow {
  readonly name: string;
  readonly address: string;
  readonly group: Group;
  /** Named with --team: an account the team itself runs. */
  readonly team: boolean;
  /** "llm, claude-opus-5-5, run by ..." for a declared resident. */
  readonly declaredAs: string;
  readonly declaredAt: number | null;
  readonly joinedAt: number;
  readonly room: string;
  /** The world's own count of this player's commands (PlayerJSON). */
  readonly commands: number;
  /** Do transactions from this account that succeeded, as the feed saw them in the scanned blocks. */
  readonly doTxs: number;
  /** Do transactions from this account that failed (refused) in the scanned blocks. */
  readonly failedTxs: number;
  /** The world's own count of rooms this player solved (PlayerJSON). */
  readonly solves: number;
  /** Rooms solved, in order, from Solved events in the scanned blocks. */
  readonly solved: readonly { readonly room: string; readonly height: number }[];
  /** Solved the Observatory, the Star Chart's last room. */
  readonly starChart: boolean;
}

export interface GroupSummary {
  readonly group: Group;
  readonly players: number;
  readonly team: number;
  readonly commands: number;
  readonly solves: number;
  readonly solvers: number;
  readonly starChart: number;
}

export interface Census {
  readonly network: string;
  readonly world: string;
  readonly height: number;
  /** WorldJSON's count. */
  readonly players: number;
  readonly rows: readonly CensusRow[];
  readonly groups: readonly GroupSummary[];
  /** The same totals without the accounts named with --team (team-funded play does not count as use). */
  readonly outsiders: readonly GroupSummary[];
  readonly source: string;
  readonly from: number;
  readonly to: number;
  readonly warnings: readonly string[];
}

/** The two groups' totals over `rows`. */
export function summarize(rows: readonly CensusRow[]): GroupSummary[] {
  return (["declared AI", "undeclared"] as const).map((g): GroupSummary => {
    const in_ = rows.filter((r) => r.group === g);
    return {
      group: g,
      players: in_.length,
      team: in_.filter((r) => r.team).length,
      commands: in_.reduce((a, r) => a + r.commands, 0),
      solves: in_.reduce((a, r) => a + r.solves, 0),
      solvers: in_.filter((r) => r.solves > 0).length,
      starChart: in_.filter((r) => r.starChart).length,
    };
  });
}

/** The Star Chart ends with a solve in the Observatory. */
export const STAR_CHART_LAST = "observatory";

export interface CensusOptions {
  readonly network: Network;
  readonly reader: WorldReader;
  /** First block to scan for events (default: 1 on a local chain; the world's first block elsewhere if known). */
  readonly from?: number;
  /** Names of accounts the team runs: marked in the table. */
  readonly team?: readonly string[];
  /** Replace the event source (tests). */
  readonly source?: Source;
}

/** Where the Warren's events start on each network: on Onyx the world was added at block 1,837,256 (README, launch transactions). */
export const FIRST_BLOCK: Readonly<Record<string, number>> = { local: 1, onyx: 1_837_256, mainnet: 1 };

export async function census(o: CensusOptions): Promise<Census> {
  const warnings: string[] = [];
  const w = await o.reader.worldView();

  const names: { name: string; ai: boolean }[] = [];
  for (let page = 1; (page - 1) * PLAYERS_PAGE < Math.max(1, w.players); page++) {
    for (const r of await o.reader.playersPage(page)) names.push({ name: r.name, ai: r.ai });
  }
  if (names.length !== w.players) {
    warnings.push(`the players pages list ${String(names.length)} players and WorldJSON counts ${String(w.players)}: the page format may have changed, or players joined or left while it was read`);
  }

  const players: PlayerView[] = [];
  for (const n of names) {
    const p = await o.reader.player(n.name);
    if (p === null) {
      warnings.push(`${n.name} is on the players page but PlayerJSON does not know it`);
      continue;
    }
    if ((p.resident !== null) !== n.ai) warnings.push(`${n.name}: the players page and PlayerJSON disagree about its AI declaration`);
    players.push(p);
  }

  const feedNet: FeedNetwork = { key: o.network.name, chainId: o.network.chainId, rpc: o.network.rpc, indexer: o.network.indexer, gnoweb: o.network.gnoweb, world: o.network.world };
  const source = o.source ?? sourceFor(feedNet);
  const to = await source.latestHeight();
  const from = o.from ?? FIRST_BLOCK[o.network.name] ?? 1;
  const byAddr = new Map(players.map((p) => [p.address, p]));
  const doOk = new Map<string, number>();
  const doFailed = new Map<string, number>();
  const solved = new Map<string, { room: string; height: number }[]>();
  const declaredAt = new Map<string, number>();
  for await (const tx of source.txs(from, to, { world: o.network.world })) {
    const who = signer(tx);
    if (byAddr.has(who) && tx.msgs.some((m) => m.kind === "call" && m.pkgPath === o.network.world && m.func === "Do")) {
      const m = tx.success ? doOk : doFailed;
      m.set(who, (m.get(who) ?? 0) + 1);
    }
    for (const e of worldEvents(tx, o.network.world)) {
      if (e.type === "Solved") {
        const list = solved.get(e.attrs.name) ?? [];
        list.push({ room: slugOfPath(e.attrs.room), height: e.height });
        solved.set(e.attrs.name, list);
      } else if (e.type === "Resident" && !declaredAt.has(e.attrs.name)) {
        declaredAt.set(e.attrs.name, e.height);
      }
    }
  }

  const team = new Set((o.team ?? []).map((t) => t.toLowerCase()));
  const rows: CensusRow[] = players.map((p) => {
    const s = solved.get(p.name) ?? [];
    const r = p.resident;
    return {
      name: p.name,
      address: p.address,
      group: r !== null ? "declared AI" : "undeclared",
      team: team.has(p.name) || team.has(p.address),
      declaredAs: r !== null ? [r.kind, r.model, r.operator ? `run by ${r.operator}` : ""].filter((x) => x !== "").join(", ") : "",
      declaredAt: r !== null ? r.declared : (declaredAt.get(p.name) ?? null),
      joinedAt: p.joined,
      room: p.slug,
      commands: p.commands,
      doTxs: doOk.get(p.address) ?? 0,
      failedTxs: doFailed.get(p.address) ?? 0,
      solves: p.solves,
      solved: s,
      starChart: s.some((x) => x.room === STAR_CHART_LAST) || (p.solved ?? []).includes(STAR_CHART_LAST),
    };
  });
  const groups = summarize(rows);
  const outsiders = summarize(rows.filter((r) => !r.team));
  return { network: o.network.name, world: o.network.world, height: w.height, players: w.players, rows, groups, outsiders, source: source.label, from, to, warnings };
}

/** A table cell from text a player wrote (model, operator): Markdown's own characters are escaped, so it shows as typed and links nothing. */
export const cell = (s: string): string => s.replace(/[\\`*_[\]<>|#!~]/gu, (c) => `\\${c}`);

/** The census as Markdown: a summary by group, then one row a player. */
export function censusMarkdown(c: Census): string {
  const out = [
    "# Declared AI and undeclared players",
    "",
    `${c.network}, world \`${c.world}\`, block ${String(c.height)}: ${String(c.players)} player${c.players === 1 ? "" : "s"}. Events and transactions from ${c.source}, blocks ${String(c.from)} to ${String(c.to)}.`,
    "",
    "\"Declared AI\" is a player that called `DeclareResident`: what it said about itself, which nothing on chain checks. \"Undeclared\" is every other player: nothing on chain proves that one is a person, and a bot that never declared itself is counted here. Counts rest on accounts, and one person can hold many.",
    "",
    "| Group | Players | Team-run | Commands | Rooms solved | Players with a solve | Finished the Star Chart | Commands per solve |",
    "|---|---|---|---|---|---|---|---|",
  ];
  const line = (g: GroupSummary, label: string): string => {
    const per = g.solves > 0 ? (g.commands / g.solves).toFixed(1) : "-";
    return `| ${label} | ${String(g.players)} | ${String(g.team)} | ${String(g.commands)} | ${String(g.solves)} | ${String(g.solvers)} | ${String(g.starChart)} | ${per} |`;
  };
  for (const g of c.groups) out.push(line(g, g.group));
  if (c.rows.some((r) => r.team)) {
    for (const g of c.outsiders) out.push(line(g, `${g.group}, without the team's accounts`));
  }
  out.push("", "| Player | Group | Declared as | Joined at | Commands | Do txs seen (failed) | Solves | Rooms solved, in order (block) | Star Chart | Team |", "|---|---|---|---|---|---|---|---|---|---|");
  const sorted = [...c.rows].sort((a, b) => (a.group === b.group ? a.name.localeCompare(b.name) : a.group === "declared AI" ? -1 : 1));
  for (const r of sorted) {
    const rooms = r.solved.map((s) => `${s.room} (${String(s.height)})`).join(", ") || "-";
    out.push(
      `| ${cell(r.name)} | ${r.group} | ${cell(r.declaredAs) || "-"} | ${String(r.joinedAt)} | ${String(r.commands)} | ${String(r.doTxs)} (${String(r.failedTxs)}) | ${String(r.solves)} | ${cell(rooms)} | ${r.starChart ? "yes" : "no"} | ${r.team ? "yes" : ""} |`,
    );
  }
  if (c.warnings.length > 0) out.push("", "Warnings:", ...c.warnings.map((x) => `- ${x}`));
  return `${out.join("\n")}\n`;
}
