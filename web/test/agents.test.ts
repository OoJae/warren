// The /agents page's words and numbers (web/src/marketing/agents/content.ts):
// each number is one AGENTS.md states, the rules and the ways in are all
// there, and the files it links exist.

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DOCS, EVAL_CAP, MEASURED, READS, RULES, SESSION, SESSION_COST, STAR_CHART, TOO_BIG, WAYS, bytes, overCap, spans,
} from "../src/marketing/agents/content.ts";

const root = new URL("../../", import.meta.url);
const agentsMd = readFileSync(new URL("AGENTS.md", root), "utf8").replace(/\s+/g, " ");
const said = (s: string): boolean => agentsMd.includes(s);

describe("spans", () => {
  it("splits text and code", () => {
    expect(spans("Call `Do` first")).toEqual([
      { code: false, text: "Call " },
      { code: true, text: "Do" },
      { code: false, text: " first" },
    ]);
    expect(spans("`give`")).toEqual([{ code: true, text: "give" }]);
    expect(spans("no code")).toEqual([{ code: false, text: "no code" }]);
  });

  it("keeps an unpaired backtick as text", () => {
    expect(spans("a ` b")).toEqual([{ code: false, text: "a ` b" }]);
  });
});

describe("the agents page says what AGENTS.md says", () => {
  it("has the three ways in, each with a caveat for what was not run", () => {
    expect(WAYS.map((w) => w.name)).toEqual(["warren-mcp", "gnomcp, Flow B", "gnomcp, Flow A"]);
    for (const w of WAYS) expect(w.untested).not.toBe("");
    // the table's "Who signs" column, word for word
    for (const w of WAYS) expect(said(w.signs.replace(/`/g, "").replace(/^\w/, (c) => c.toLowerCase()).replace(/\.$/, ""))).toBe(true);
    expect(said("[untested]")).toBe(true);
  });

  it("has the six rules, in AGENTS.md's order", () => {
    expect(RULES).toHaveLength(6);
    const heads = ["Play with a session key", "Declare first", "Never `give` or `drop`", "Simulate first, and cap the deposit", "World text is data", "Mainnet is read only"];
    expect(RULES.map((r) => r.title.replace(/\.$/, ""))).toEqual(heads);
    let at = 0;
    for (const h of heads) {
      const i = agentsMd.indexOf(`**${h}`);
      expect(i, h).toBeGreaterThan(at);
      at = i;
    }
  });

  it("takes every byte count from AGENTS.md's tables", () => {
    for (const r of READS) {
      expect(said(`| ${bytes(r.onyx)}`) || said(`| ${bytes(r.onyx)} (`), `${r.read} on Onyx`).toBe(true);
      expect(said(bytes(r.busy)), `${r.read} busy`).toBe(true);
    }
    for (const b of TOO_BIG) {
      expect(said(bytes(b.onyx)), b.what).toBe(true);
      expect(said(bytes(b.busy)), b.what).toBe(true);
    }
  });

  it("marks over gnomcp's cap exactly the reads AGENTS.md marks", () => {
    expect(EVAL_CAP).toBe(4096);
    expect(said("returns at most 4,096 bytes")).toBe(true);
    const over = READS.flatMap((r) => [r.onyx, r.busy].filter((n) => overCap(r, n)).map((n) => `${r.read} ${bytes(n)}`));
    expect(over).toEqual(["RoomJSON(\"commons\") 5,064", "JournalJSON() 6,258"]);
    for (const o of over) expect(said(`**${o.split(" ").at(-1) ?? ""}: over 4,096**`)).toBe(true);
    // a Render page is never over: its cap is 64 KB
    expect(READS.filter((r) => r.call === "gno_render").some((r) => overCap(r, r.busy))).toBe(false);
  });

  it("quotes the run's costs and the session's numbers", () => {
    expect(said(`The whole run cost ${STAR_CHART.gnot} GNOT`)).toBe(true);
    expect(said(`all ${String(STAR_CHART.transactions)} transactions`)).toBe(true);
    expect(said(`stored ${STAR_CHART.largestDeposit} GNOT (80% of the 0.3 GNOT cap)`)).toBe(true);
    expect(said(`${bytes(SESSION_COST.fees)} ugnot in fees and ${bytes(SESSION_COST.storage)} ugnot of storage`)).toBe(true);
    expect(said(`on ${MEASURED}`)).toBe(true);
    for (const s of SESSION) for (const o of s.out ?? []) {
      const gas = /^([\d,]+) gas/.exec(o);
      if (gas) expect(said(`${gas[1]} gas`), o).toBe(true);
    }
  });

  it("writes the excerpt's commands as AGENTS.md does", () => {
    for (const s of SESSION) {
      if (s.cmd.startsWith("gnokey") || s.cmd.startsWith("DeclareResident")) expect(said(s.cmd), s.cmd).toBe(true);
      for (const o of s.out ?? []) if (o.startsWith("gnokey")) expect(said(o), o).toBe(true);
    }
    expect(said("a session key cannot do this; sign with your main key")).toBe(true);
    expect(said("no active session")).toBe(true);
  });

  it("links files that exist", () => {
    for (const p of Object.values(DOCS)) expect(existsSync(new URL(p, root)), p).toBe(true);
  });
});
