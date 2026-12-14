import type { Source, Tx } from "@warren/feed";
import { describe, expect, it } from "vitest";

import { network } from "../src/config.ts";
import type { PlayerRow, PlayerView, WorldReader } from "../src/reads.ts";
import { STAR_CHART_LAST, cell, census, censusMarkdown } from "../src/table.ts";

const WORLD = "gno.land/r/nym-warren001/world/v1";
const ROOM = (s: string): string => `gno.land/r/nym-warren001/rooms/${s}/v1`;
const ADA = "g1e53rwx7qpkf78l6yvmgcwr0krwvf35ep953274";
const LUMEN = "g1wgajj7e2j64zy3j2uq49dq5fw6ad7uhhqj6jn6";
const BOB = "g1lnjmfqckkzxa2rrsqv259tkrc02h5g0qvd26d4";

function pv(name: string, address: string, o: Partial<PlayerView> = {}): PlayerView {
  return { name, address, slug: "commons", room: ROOM("commons"), inventory: [], solves: 0, commands: 0, joined: 1, last: 1, resident: null, solved: null, ...o };
}

const PLAYERS: Record<string, PlayerView> = {
  ada: pv("ada", ADA, { solves: 3, commands: 14 }),
  lumen: pv("lumen", LUMEN, { solves: 3, commands: 16, resident: { kind: "llm", model: "claude-opus-5-5", operator: "the | team", session: "", declared: 41 } }),
  bob: pv("bob", BOB, { commands: 1, resident: { kind: "llm", model: "a language model", operator: "", session: "", declared: 9 } }),
};
const ROWS: PlayerRow[] = [
  { name: "ada", ai: false, solved: 3, commands: 14 },
  { name: "lumen", ai: true, solved: 3, commands: 16 },
  { name: "bob", ai: true, solved: 0, commands: 1 },
];

function reader(rows = ROWS, players = PLAYERS, count = rows.length): WorldReader {
  return {
    world: WORLD,
    qeval: () => Promise.resolve(""),
    render: () => Promise.resolve(""),
    worldView: () => Promise.resolve({ path: WORLD, spawn: ROOM("commons"), successor: "", rooms: 6, players: count, items: 3, height: 500 }),
    rooms: () => Promise.resolve([]),
    room: () => Promise.resolve(null),
    player: (n) => Promise.resolve(players[n] ?? null),
    playersPage: (page) => Promise.resolve(page === 1 ? rows : []),
  };
}

function doTx(h: number, who: string, ok: boolean, events: Tx["events"] = []): Tx {
  return {
    hash: `h${String(h)}`, height: h, index: 0, success: ok, gasWanted: 1, gasUsed: 1, error: ok ? "" : "refused", log: "",
    msgs: [{ kind: "call", caller: who, pkgPath: WORLD, func: "Do", args: ["x"], send: "", maxDeposit: "" }],
    events,
  };
}
const solved = (room: string, name: string): Tx["events"][number] => ({ kind: "gno", type: "Solved", pkgPath: WORLD, attrs: [{ key: "room", value: ROOM(room) }, { key: "name", value: name }] });

const source: Source = {
  label: "test source",
  span: 100,
  latestHeight: () => Promise.resolve(500),
  async *txs() {
    yield doTx(10, ADA, true, [solved("library", "ada")]);
    yield doTx(11, ADA, false);
    yield doTx(40, LUMEN, true, [solved("library", "lumen")]);
    yield doTx(60, LUMEN, true, [solved("lab", "lumen")]);
    yield doTx(90, LUMEN, true, [solved(STAR_CHART_LAST, "lumen")]);
    // A room's own event with the same name is not the world's.
    yield doTx(91, BOB, true, [{ kind: "gno", type: "Solved", pkgPath: ROOM("lab"), attrs: [{ key: "room", value: ROOM(STAR_CHART_LAST) }, { key: "name", value: "bob" }] }]);
    await Promise.resolve();
  },
};

describe("census", () => {
  it("splits players into declared AI and undeclared, with commands, solves and the Star Chart", async () => {
    const c = await census({ network: network("local", { rpc: "http://127.0.0.1:34857", indexer: "none" }), reader: reader(), source, team: ["lumen", BOB] });
    expect(c.warnings).toEqual([]);
    expect(c.groups).toEqual([
      { group: "declared AI", players: 2, team: 2, commands: 17, solves: 3, solvers: 1, starChart: 1 },
      { group: "undeclared", players: 1, team: 0, commands: 14, solves: 3, solvers: 1, starChart: 0 },
    ]);
    const lumen = c.rows.find((r) => r.name === "lumen");
    expect(lumen).toMatchObject({ group: "declared AI", doTxs: 3, failedTxs: 0, starChart: true, declaredAs: "llm, claude-opus-5-5, run by the | team", declaredAt: 41 });
    expect(lumen?.solved).toEqual([{ room: "library", height: 40 }, { room: "lab", height: 60 }, { room: "observatory", height: 90 }]);
    expect(c.rows.find((r) => r.name === "ada")).toMatchObject({ group: "undeclared", doTxs: 1, failedTxs: 1, starChart: false });
    expect(c.rows.find((r) => r.name === "bob")).toMatchObject({ starChart: false, team: true });
    expect(c.rows.some((r) => (r.group as string) === "human")).toBe(false);
    expect(c.outsiders).toEqual([
      { group: "declared AI", players: 0, team: 0, commands: 0, solves: 0, solvers: 0, starChart: 0 },
      { group: "undeclared", players: 1, team: 0, commands: 14, solves: 3, solvers: 1, starChart: 0 },
    ]);
    expect(censusMarkdown(c)).toContain("| declared AI, without the team's accounts | 0 | 0 | 0 | 0 | 0 | 0 | - |");
  });

  it("warns when the page and the world disagree", async () => {
    const c = await census({ network: network("local"), reader: reader(ROWS, { ...PLAYERS, bob: { ...PLAYERS.bob, resident: null } as PlayerView }, 4), source });
    expect(c.warnings.join("\n")).toMatch(/list 3 players and WorldJSON counts 4/u);
    expect(c.warnings.join("\n")).toMatch(/bob: the players page and PlayerJSON disagree/u);
  });

  it("writes Markdown with the two groups and a row a player, escaping what players wrote", async () => {
    const c = await census({ network: network("local"), reader: reader(), source });
    const md = censusMarkdown(c);
    expect(md).toContain("| declared AI | 2 | 0 | 17 | 3 | 1 | 1 | 5.7 |");
    expect(md).toContain("| undeclared | 1 | 0 | 14 | 3 | 1 | 0 | 4.7 |");
    expect(md).toContain("| lumen | declared AI | llm, claude-opus-5-5, run by the \\| team | 1 | 16 | 3 (0) | 3 | library (40), lab (60), observatory (90) | yes |  |");
    expect(md).toMatch(/nothing on chain proves that one is a person/u);
    expect(md).not.toMatch(/\| human \|/u);
    expect(md).not.toContain("without the team's accounts");
    expect(cell("[x](http://e.org) <b>")).toBe("\\[x\\](http://e.org) \\<b\\>");
  });
});
