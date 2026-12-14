// The warden's report: JSON for tools, Markdown for people. Command text,
// player names and room titles are players' words: in Markdown they are
// cleaned and escaped, never formatted.

import { gnot, plainText, type Network } from "@warren/feed";
import type { Analysis, Command, RoomFindings, StorageMove } from "./analyze.ts";
import { flagCall, type FlagCall } from "./flag.ts";

export interface ReportMeta {
  readonly generatedAt: string;
  readonly network: Network;
  readonly source: string;
  readonly from: number;
  readonly to: number;
  /** WorldJSON's policy, when it was read */
  readonly policy?: string;
  readonly notes?: readonly string[];
}

export interface RoomReport extends RoomFindings {
  readonly flag: FlagCall | null;
}

export interface WardenReport {
  readonly generatedAt: string;
  readonly network: { readonly key: string; readonly chainId: string; readonly rpc: string; readonly indexer: string | null; readonly world: string };
  readonly source: string;
  readonly range: { readonly from: number; readonly to: number };
  readonly totals: Analysis["totals"];
  readonly norm: Analysis["norm"];
  readonly heavyAt: number;
  readonly thresholds: Analysis["thresholds"];
  readonly notes: readonly string[];
  readonly rooms: readonly RoomReport[];
}

export function buildReport(a: Analysis, meta: ReportMeta): WardenReport {
  return {
    generatedAt: meta.generatedAt,
    network: { key: meta.network.key, chainId: meta.network.chainId, rpc: meta.network.rpc, indexer: meta.network.indexer, world: meta.network.world },
    source: meta.source,
    range: { from: meta.from, to: meta.to },
    totals: a.totals,
    norm: a.norm,
    heavyAt: a.heavyAt,
    thresholds: a.thresholds,
    notes: meta.notes ?? [],
    rooms: a.rooms.map((r) => ({ ...r, flag: r.flagged ? flagCall(meta.network, r, meta.policy) : null })),
  };
}

/** Players' text, made safe for Markdown: one line, no controls, escaped, capped. */
export function mdText(s: string, max = 60): string {
  return plainText(s, max).replace(/[\\`*_[\]()<>|~!#&]/g, (c) => `\\${c}`);
}

const short = (h: string): string => `\`${h}\``;
const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const mgas = (g: number): string => `${(g / 1e6).toFixed(1)}M`;
const bytes = (n: number): string => `${n.toLocaleString("en-US")} B`;

function who(account: string, name: string): string {
  return name ? `${mdText(name, 24)} (\`${account}\`)` : `\`${account}\``;
}

function cmdLine(c: Command, nameOf: (a: string) => string): string {
  const what = c.func === "Do" ? `"${mdText(c.command, 48)}"` : c.func;
  const fail = c.failure ? `, failed (${c.failure.kind})` : "";
  return `h${String(c.height)} ${short(c.hash)} ${who(c.caller, nameOf(c.caller))} ${what}: ${mgas(c.gasUsed)} gas of ${mgas(c.gasWanted)} wanted${fail}`;
}

function moveLine(m: StorageMove, nameOf: (a: string) => string, verb: string): string {
  const realm = m.realm ? ` in \`${m.realm}\`` : "";
  const what = m.command ? ` "${mdText(m.command, 48)}"` : "";
  return `h${String(m.height)} ${short(m.hash)} ${who(m.account, nameOf(m.account))}${what}: ${verb} ${bytes(m.bytes)} (${gnot(m.ugnot)})${realm}`;
}

function roomName(r: RoomFindings): string {
  const title = r.title ? ` ${mdText(r.title, 48)}` : "";
  return `${mdText(r.slug, 40)}${title ? ` -${title}` : ""}`;
}

export function renderMarkdown(rep: WardenReport, nameOf: (a: string) => string = () => ""): string {
  const L: string[] = [];
  const t = rep.thresholds;
  const flagged = rep.rooms.filter((r) => r.flagged);
  L.push("# Warren warden report", "");
  L.push(`- Network: **${rep.network.key}** (chain \`${rep.network.chainId}\`), world \`${rep.network.world}\``);
  L.push(`- Source: ${rep.source}; heights ${String(rep.range.from)} to ${String(rep.range.to)}; generated ${rep.generatedAt}`);
  L.push(
    `- World calls: ${String(rep.totals.txs)}; commands: ${String(rep.totals.commands)} (${String(rep.totals.failed)} failed, ${String(rep.totals.unattributed)} not placed in a room)`,
  );
  L.push(
    `- Normal command: ${mgas(rep.norm.gas)} gas (${rep.norm.fallback ? `fallback: only ${String(rep.norm.sample)} successful commands` : `median of ${String(rep.norm.sample)}`}); heavy at ${mgas(rep.heavyAt)}`,
  );
  L.push(
    `- Thresholds: siphon at ${gnot(t.siphon.minUgnot)} charged to visitors; gas bomb at ${String(t.gasBomb.minTxs)} commands over ${String(t.gasBomb.factor)}x the norm and ${mgas(t.gasBomb.minGas)}; panicky at ${String(t.panics.minPanics)} panics and ${String(Math.round(t.panics.minRate * 100))}% of commands; broken at the same, panics and rejections together; stateless after ${String(t.stateless.minCommands)} visitor commands`,
  );
  L.push(
    t.demonstrations.length > 0
      ? `- Rejections by design (they count toward no verdict): ${t.demonstrations.map((p) => `\`${mdText(p, 80)}\``).join(", ")}`
      : "- Rejections by design: none (every rejected command counts)",
  );
  for (const n of rep.notes) L.push(`- Note: ${mdText(n, 300)}`);
  L.push("");

  L.push(`## Flagged rooms (${String(flagged.length)})`, "");
  if (flagged.length === 0) L.push("None crossed a threshold.", "");
  for (const r of flagged) {
    L.push(`### ${roomName(r)}`, "");
    L.push(`\`${r.path}\`, owner \`${r.owner || "?"}\`, ${r.listed ? "listed" : "unlisted"}; ${plural(r.commands, "command")} from ${plural(r.visitors, "account")}`, "");
    if (r.verdicts.includes("siphon")) {
      L.push(
        `**Deposit siphon.** Visitors paid ${gnot(r.charged.ugnot)} for ${bytes(r.charged.bytes)} stored by the room in ${plural(r.charged.txs, "command")}` +
          (r.attempted.txs > 0
            ? `; ${plural(r.attempted.txs, "more was", "more were")} stopped by the deposit cap (${bytes(r.attempted.bytes)}, ${gnot(r.attempted.ugnot)})`
            : "") +
          (r.freed.txs > 0 ? `; ${bytes(r.freed.bytes)} were freed since, refunding ${gnot(r.freed.ugnot)}` : "") +
          ".",
        "",
      );
      if (r.payers.length > 0) {
        L.push("| Paid by | Bytes | GNOT | Commands |", "|---|---:|---:|---:|");
        for (const p of r.payers) L.push(`| ${who(p.account, p.name)} | ${p.bytes.toLocaleString("en-US")} | ${gnot(p.ugnot).replace(" GNOT", "")} | ${String(p.txs)} |`);
        L.push("");
      }
      for (const m of r.growthEvidence) L.push(`- ${moveLine(m, nameOf, "stored")}`);
      for (const m of r.attemptEvidence) L.push(`- ${moveLine(m, nameOf, "stopped by the cap:")}`);
      for (const m of r.freedEvidence) L.push(`- ${moveLine(m, nameOf, "freed")}${m.owner ? " (the owner, refunded)" : ""}`);
      L.push("");
    }
    if (r.verdicts.includes("gas-bomb")) {
      L.push(`**Gas bomb.** ${plural(r.heavyCount, "command")} used at least ${mgas(rep.heavyAt)} gas (the norm is ${mgas(rep.norm.gas)}); the heaviest:`, "");
      for (const c of r.heavy) L.push(`- ${cmdLine(c, nameOf)}`);
      L.push("");
    }
    if (r.verdicts.includes("panicky")) {
      L.push(`**Panics.** ${String(r.panicCount)} of ${plural(r.commands, "command")} panicked inside the room's code:`, "");
      for (const c of r.panics) L.push(`- ${cmdLine(c, nameOf)}`);
      L.push("");
    }
    if (r.verdicts.includes("broken")) {
      const also = r.panicCount > 0 ? `, and its code panicked in ${String(r.panicCount)} more` : "";
      L.push(
        `**Broken.** The world rejected what the room's code returned (a reply that breaks the room contract, describe text over its limit, or a call back into the world) in ${String(r.rejectedCount)} of ${plural(r.commands, "command")}${also}. Nothing a rejected reply asked for was applied, but each of those commands failed, and from gnoweb or gnokey still paid its fee:`,
        "",
      );
      for (const c of [...r.rejections, ...r.panics].sort((a, b) => a.height - b.height)) L.push(`- ${cmdLine(c, nameOf)}`);
      L.push("");
    }
    if (r.flag) {
      L.push("Flag it (any joined player's key; a steward's to act on it):", "", "```sh", r.flag.gnokey, "```", "");
      L.push(`Or on gnoweb: <${r.flag.gnoweb}>`, "");
      L.push("Then the stewards may unlist it:", "", "```sh", r.flag.unlist, "```", "");
    }
  }

  L.push("## Every room", "");
  if (rep.rooms.length === 0) {
    L.push("No room has seen traffic in these heights.", "");
    return L.join("\n");
  }
  L.push("| Room | Commands | Visitors | Failed (panic/rejected/deposit/gas/refused/other) | Median gas | Max gas | Visitors paid for storage | Storage | Findings |");
  L.push("|---|---:|---:|---|---:|---:|---|---|---|");
  for (const r of rep.rooms) {
    const f = r.failures;
    const failed = `${String(f.panic)}/${String(f.rejected)}/${String(f.deposit)}/${String(f.gas)}/${String(f.refused)}/${String(f.other)}`;
    const paid = r.charged.bytes > 0 ? `${bytes(r.charged.bytes)}, ${gnot(r.charged.ugnot)}` : r.attempted.bytes > 0 ? `0 (${bytes(r.attempted.bytes)} refused by caps)` : "0";
    L.push(
      `| ${mdText(r.slug, 40)} | ${String(r.commands)} | ${String(r.visitors)} | ${failed} | ${r.gas.median ? mgas(r.gas.median) : "-"} | ${r.gas.max ? mgas(r.gas.max) : "-"} | ${paid} | ${storageBadge(r)} | ${findings(r)} |`,
    );
  }
  L.push("");
  L.push(
    "Failed: **panic**, the room's code panicked; **rejected**, the world refused what the room's code handed it (a reply, describe text or a call back into the world), so nothing was applied, but the command failed: rejections count toward **broken**, except in a room listed as a demonstration (rejections by design); **refused**, the world refused the player (not joined, no such exit, ...).",
  );
  L.push("");
  L.push(
    "Storage: **stateless** means visitors' commands ran the room's code and never grew its storage; **stateful**, some did (below the siphon threshold unless flagged); **no code**, the room has no handler or describe func; **unobserved**, too few visitor commands to say.",
  );
  L.push("");
  return L.join("\n");
}

/** The Findings column: the verdicts, and a demonstration's rejections, which count toward none. */
function findings(r: RoomFindings): string {
  const out: string[] = [...r.verdicts];
  if (r.demonstration && r.rejectedCount > 0) out.push(`${plural(r.rejectedCount, "rejection")} by design`);
  return out.join(", ") || "-";
}

function storageBadge(r: RoomFindings): string {
  switch (r.storage) {
    case "stateless":
      return "**stateless**";
    case "stateful":
      return "stateful";
    case "no-code":
      return "no code";
    case "unobserved":
      return "unobserved";
  }
}
