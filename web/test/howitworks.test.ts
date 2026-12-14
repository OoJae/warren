// /how-it-works says what the code does: every path it links exists, every
// limit it quotes is the Gno constant, every refusal it quotes is in the test
// that pins it, and every function it names is defined where it says.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { grids } from "../src/landing/voxel/grids_gen.ts";
import { LIMITS, LIMIT_FILES, MARKS, RULES, STEPS, citedPaths, spans } from "../src/marketing/howitworks/content.ts";

const root = join(import.meta.dirname, "..", "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");

// where a name's receiver is defined: the world's types, and the packages it imports
const HOME: Readonly<Partial<Record<string, string>>> = {
  "": "gno/r/nym-warren001/world/v1/world.gno",
  core: "gno/r/nym-warren001/world/v1/world.gno",
  turn: "gno/r/nym-warren001/world/v1/world.gno",
  room: "gno/r/nym-warren001/world/v1/world.gno",
  grammar: "gno/p/nym-warren001/grammar/v1/grammar.gno",
  kit: "gno/p/nym-warren001/kit/v1/kit.gno",
  scene: "gno/p/nym-warren001/scene/v1/scene.gno",
};

const METHODS = new Set(["core", "turn", "room"]);

describe("/how-it-works cites only what is in the repository", () => {
  it("links files that exist", () => {
    const paths = citedPaths();
    expect(paths.length).toBeGreaterThan(10);
    for (const p of paths) expect(existsSync(join(root, p)), p).toBe(true);
  });

  it("quotes each limit as its Gno source defines it", () => {
    for (const [name, value] of Object.entries(LIMITS)) {
      const src = read(LIMIT_FILES[name as keyof typeof LIMITS]);
      const m = new RegExp(`\\b${name}\\s*=\\s*(\\d+)`).exec(src);
      expect(m?.[1], name).toBe(String(value));
    }
  });

  it("quotes every refusal from the file that has it", () => {
    for (const r of RULES) expect(read(r.file), r.file).toContain(r.said);
    for (const m of MARKS) expect(read(m.saidIn), m.saidIn).toContain(m.said);
  });

  it("links each rule to an attack filetest", () => {
    expect(RULES).toHaveLength(9);
    for (const r of RULES) expect(r.file).toMatch(/^gno\/r\/nym-warren001\/attacks\/suite\/v1\/filetests\/attack_[a-z]+_filetest\.gno$/);
    expect(new Set(RULES.map((r) => r.file)).size).toBe(RULES.length);
  });

  it("names functions that are defined where it says", () => {
    for (const s of STEPS) {
      for (const name of s.code) {
        const dot = name.lastIndexOf(".");
        const [recv, fn] = dot < 0 ? ["", name] : [name.slice(0, dot), name.slice(dot + 1)];
        if (recv === "runtime") continue; // the chain's own
        const home = HOME[recv];
        expect(home, name).toBeDefined();
        const src = read(home ?? "");
        const method = new RegExp(`^func \\((?:\\w+ )?\\*?${recv}\\) ${fn}\\(`, "m");
        const plain = new RegExp(`^func ${fn}\\(`, "m");
        expect(METHODS.has(recv) ? method.test(src) : plain.test(src), name).toBe(true);
      }
      // the diagram's label too: r.handle is the call itself
      if (s.fn === "r.handle") expect(read(HOME[""] ?? "")).toContain("r.handle(cross(cur)");
    }
  });
});

describe("/how-it-works shows one command in order", () => {
  it("numbers the steps, one of them in the room's realm", () => {
    expect(STEPS.map((s) => s.n)).toEqual(["01", "02", "03", "04", "05", "06"]);
    expect(STEPS.filter((s) => s.room).map((s) => s.n)).toEqual(["04"]);
  });

  it("draws only with the world's sprites", () => {
    for (const name of [...STEPS.map((s) => s.sprite), ...MARKS.map((m) => m.sprite), "lantern.lit"]) {
      expect(grids[name], name).toBeDefined();
    }
  });
});

describe("code spans", () => {
  it("splits on backticks, keeping each part's offset", () => {
    expect(spans("a `b` c")).toEqual([
      { off: 0, text: "a ", code: false },
      { off: 3, text: "b", code: true },
      { off: 5, text: " c", code: false },
    ]);
    expect(spans("`x`")).toEqual([{ off: 1, text: "x", code: true }]);
    expect(spans("plain")).toEqual([{ off: 0, text: "plain", code: false }]);
  });
});
