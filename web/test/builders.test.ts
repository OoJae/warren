// /builders states nothing the repo does not: every quote is still in the
// file it names, every number in its quote, every test it cites exists, and
// the gallery shows only what it should.

import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../src/build/templates.ts";
import { grids } from "../src/landing/voxel/grids_gen.ts";
import {
  ATTACKS_DIR, DIG_EXCERPT, DIG_EXCERPT_PATH, FOR_BUILDERS, FOR_VISITORS, GALLERY_MAX, KITTEST_EXCERPT, KITTEST_EXCERPT_PATH, MEASURED,
  TEMPLATE_EXCERPT, TEMPLATE_FACTS, TEMPLATES_README, fromLine, galleryRooms, lineRange, linesOf,
} from "../src/marketing/builders/content.ts";
import type { RoomSummary } from "../src/world/types.ts";

const repoPath = (p: string): URL => new URL(`../../${p}`, import.meta.url);
const repo = (p: string): string => readFileSync(repoPath(p), "utf8");
const flat = (s: string): string => s.replace(/\s+/g, " ");

describe("the code the page quotes", () => {
  it("cuts the Container template from the Workshop's own source", () => {
    const t = TEMPLATES.find((x) => x.id === "container");
    expect(t).toBeDefined();
    expect(TEMPLATE_EXCERPT.startsWith("// chest is built by a function")).toBe(true);
    expect(TEMPLATE_EXCERPT.endsWith("return kit.Unknown(ctx)\n}")).toBe(true);
    expect(t?.source(t.name)).toContain(TEMPLATE_EXCERPT);
  });

  it("quotes Dig and the kittest session exactly", () => {
    expect(repo(DIG_EXCERPT_PATH)).toContain(DIG_EXCERPT);
    expect(repo(KITTEST_EXCERPT_PATH)).toContain(KITTEST_EXCERPT);
  });

  it("cuts from a marker line, or gives nothing", () => {
    expect(fromLine("a\n// b\nc\n\n", "// b")).toBe("// b\nc");
    expect(fromLine("a\nb", "// none")).toBe("");
  });
});

describe("the numbers the page states", () => {
  it("are each in the sentence of the file that measured them", () => {
    for (const [name, m] of Object.entries(MEASURED)) {
      expect(flat(repo(m.source)), name).toContain(flat(m.quote));
      for (const [k, v] of Object.entries(m)) {
        if (k !== "source" && k !== "quote") expect(m.quote, `${name}.${k}`).toContain(v);
      }
    }
  });

  it("gives each template's handler gas as the templates README's table does", () => {
    const readme = repo(TEMPLATES_README);
    for (const t of TEMPLATES) {
      const f = TEMPLATE_FACTS[t.id];
      if (f.readme === null) {
        expect(f.gas, t.id).toBeNull();
        expect(t.source(t.name), t.id).toContain("}, nil, nil)");
        continue;
      }
      const row = readme.split("\n").find((l) => l.startsWith(`| \`${f.readme}\` |`));
      expect(row, t.id).toBeDefined();
      expect(row?.trimEnd().endsWith(`| ${f.gas ?? ""} |`), t.id).toBe(true);
    }
  });

  it("counts every template within the 15 to 40 lines templates.ts promises", () => {
    for (const t of TEMPLATES) {
      expect(linesOf(t), t.id).toBeGreaterThanOrEqual(15);
      expect(linesOf(t), t.id).toBeLessThanOrEqual(40);
    }
    const [lo, hi] = lineRange();
    expect(lo).toBeLessThanOrEqual(hi);
    expect(TEMPLATES.map(linesOf)).toContain(lo);
    expect(TEMPLATES.map(linesOf)).toContain(hi);
  });

  it("draws each template with one of the world's sprites", () => {
    expect(TEMPLATES).toHaveLength(7);
    for (const t of TEMPLATES) expect(grids[TEMPLATE_FACTS[t.id].sprite], t.id).toBeDefined();
  });
});

describe("the guarantees", () => {
  it("cite filetests that exist and that the authority model names", () => {
    const readme = repo("README.md");
    for (const g of [...FOR_VISITORS, ...FOR_BUILDERS]) {
      for (const t of g.tests) {
        expect(existsSync(repoPath(`${ATTACKS_DIR}/${t}`)), t).toBe(true);
        expect(readme, t).toContain(`\`${t}\``);
      }
    }
  });
});

describe("the gallery", () => {
  const W = "gno.land/r/nym-warren001/world/v1";
  const room = (slug: string, o: Partial<RoomSummary> = {}): RoomSummary => ({
    slug, path: `gno.land/r/nym-warren001/rooms/${slug}/v1`, title: slug, owner: "", x: 0, y: 0, placed: true, count: 0, listed: true,
    visits: 0, solves: 0, ...o,
  });

  it("shows listed rooms only, never the world's own, never a bad slug", () => {
    const got = galleryRooms([
      room("commons"),
      room("hidden", { listed: false }),
      room("threshold", { path: W }),
      room("Bad/slug"),
      room("library"),
    ], W);
    expect(got.map((r) => r.slug)).toEqual(["commons", "library"]);
  });

  it("puts the most visited first, the directory's order among equals", () => {
    const got = galleryRooms([room("a", { visits: 1 }), room("b", { visits: 5 }), room("c", { visits: 1 }), room("d")], W);
    expect(got.map((r) => r.slug)).toEqual(["b", "a", "c", "d"]);
  });

  it("shows at most twelve, and leaves the directory as it was", () => {
    const all = Array.from({ length: 20 }, (_, i) => room(`r${String(i)}`, { visits: i }));
    const before = all.map((r) => r.slug);
    const got = galleryRooms(all, W);
    expect(got).toHaveLength(GALLERY_MAX);
    expect(GALLERY_MAX).toBe(12);
    expect(got[0]?.slug).toBe("r19");
    expect(all.map((r) => r.slug)).toEqual(before);
  });
});
