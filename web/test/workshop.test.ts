// The Workshop (docs/design-web.md §1.3): the room lint against the
// templates, the launch rooms and the attack rooms in gno/; the files it
// writes; the one-line resubmission mark; package status; the deploy numbers;
// and the read-only chain questions it asks.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addPackageMessage } from "@warren/session-signer";
import { ReadError, type Rpc } from "../src/chain/rpc.ts";
import { validate } from "../src/scene/scene.ts";
import { DEPOSIT_FLOOR_UGNOT, GAS_ESTIMATE, depositCap, deployFee, deployGas, deployCommand, amountText } from "../src/build/deposit.ts";
import {
  type MemFile, modFile, packageFiles, packageName, pathProblem, roomPath, sceneOf, sourceBytes, splitRoomPath, withPackage, withScene,
} from "../src/build/files.ts";
import { type LintReport, lintRoom } from "../src/build/lint.ts";
import { claSigned, mayDeployTo, packageFiles as remoteFiles, pkgMeta, submissionPolicy } from "../src/build/remote.ts";
import { type KeyValueStore, fingerprint, prepare, remember, resubmitCount, submissionAt, submissions, withResubmitMark } from "../src/build/resubmit.ts";
import { parsePkgMeta, phaseOf } from "../src/build/status.ts";
import { TEMPLATES, templateById } from "../src/build/templates.ts";

const GNO = join(import.meta.dirname, "../../gno/r/nym-warren001");
const ME = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const OTHER = "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj";

function onDisk(dir: string): MemFile[] {
  return readdirSync(dir).filter((f) => f.endsWith(".gno") || f === "gnomod.toml").map((f) => ({ name: f, body: readFileSync(join(dir, f), "utf8") }));
}

const rules = (r: LintReport, severity?: string): string[] => r.findings.filter((f) => severity === undefined ? f.severity !== "note" : f.severity === severity).map((f) => f.rule);

/** A template's room as the Workshop writes it, for `me`, with `edit` applied to its source. */
function draft(id: string, edit: (src: string) => string = (s) => s, signer: string | null = ME): LintReport {
  const t = templateById(id);
  if (!t) throw new Error(id);
  const path = roomPath(ME, t.name);
  return lintRoom(packageFiles(path, edit(t.source(t.name))), { path, signer });
}

describe("the templates", () => {
  it("are whole rooms of 15 to 40 lines that the check passes clean", () => {
    for (const t of TEMPLATES) {
      const src = t.source(t.name);
      const lines = src.trimEnd().split("\n").length;
      expect(lines, t.id).toBeGreaterThanOrEqual(15);
      expect(lines, t.id).toBeLessThanOrEqual(40);
      expect(src).toMatch(new RegExp(`^package ${t.name}$`, "mu"));
      const r = draft(t.id);
      expect(rules(r), t.id).toEqual([]);
      expect(r.spec?.scene, t.id).toBe(t.scene);
      expect(validate(t.scene), t.id).toBe("");
      // scenery registers with no code, and the world lists it at once
      expect(r.code, t.id).toBe(t.id !== "scenery");
    }
  });

  it("each start their handler with kit.Check and end it with kit.Unknown", () => {
    for (const t of TEMPLATES.filter((x) => x.id !== "scenery")) {
      const src = t.source(t.name);
      const body = src.slice(src.indexOf("func handle("));
      expect(body.split("\n")[1]?.trim(), t.id).toBe("kit.Check(ctx, cur)");
      expect(body.trimEnd().split("\n").slice(-2)[0]?.trim(), t.id).toBe("return kit.Unknown(ctx)");
    }
  });
});

describe("the room lint on the launch rooms", () => {
  it("finds nothing wrong in any of them", () => {
    for (const d of readdirSync(join(GNO, "rooms"))) {
      const dir = join(GNO, "rooms", d, "v1");
      if (!existsSync(dir)) continue;
      const r = lintRoom(onDisk(dir), { path: `gno.land/r/nym-warren001/rooms/${d}/v1`, deployed: true });
      expect(rules(r), d).toEqual([]);
    }
  });
});

describe("the room lint on the attack rooms (gno/r/nym-warren001/attacks)", () => {
  // what each is caught for; the rest attack at run time, where reading the code cannot see them
  const caught: Record<string, string[]> = {
    careless: ["check-missing", "handler-exported"],
    leech: ["visitor-pays"],
    naive: ["check-missing", "visitor-pays", "unknown-last"],
    hoarder: ["visitor-pays", "owner-can-change"],
    deputy: ["handler-missing", "owner-can-change"],
    clog: ["give-kind"],
    framer: ["register-init"],
    shouty: ["register-init"],
    puppet: ["register-init", "update-room"],
    twice: ["register-twice", "update-room"],
    reenter: ["register-twice"],
    vandal: ["update-room", "show"],
    teleport: ["go-exit"],
    trap: ["owner-can-change"],
    siphon: ["owner-can-change"],
    duster: ["register"],
    stewards: ["register"],
    suite: ["register"],
  };
  const attacks = readdirSync(join(GNO, "attacks")).filter((d) => existsSync(join(GNO, "attacks", d, "v1")));

  it("catches what reading the code can catch", () => {
    for (const [d, want] of Object.entries(caught)) {
      expect(attacks, d).toContain(d);
      const r = lintRoom(onDisk(join(GNO, "attacks", d, "v1")), { path: `gno.land/r/nym-warren001/attacks/${d}/v1`, deployed: true });
      for (const rule of want) expect(rules(r), `${d}: ${rule}`).toContain(rule);
    }
  });

  it("reads every one without throwing", () => {
    for (const d of attacks) {
      expect(() => lintRoom(onDisk(join(GNO, "attacks", d, "v1")), { path: `gno.land/r/nym-warren001/attacks/${d}/v1`, deployed: true })).not.toThrow();
    }
  });
});

describe("the room lint on edits to a template", () => {
  const cases: [string, string, (s: string) => string, string][] = [
    ["no kit.Check", "door", (s) => s.replace("\tkit.Check(ctx, cur)\n", ""), "check-missing"],
    ["kit.Check not first", "door", (s) => s.replace("\tkit.Check(ctx, cur)\n", "").replace("\treturn kit.Unknown(ctx)", "\tkit.Check(ctx, cur)\n\treturn kit.Unknown(ctx)"), "check-first"],
    ["an exported handler", "riddle", (s) => s.replaceAll("handle", "Handle"), "handler-exported"],
    ["a handler of the wrong shape", "riddle", (s) => s.replace("func handle(cur realm, ctx kit.Ctx) kit.Reply", "func handle(ctx kit.Ctx) kit.Reply"), "handler-signature"],
    ["a handler that is not there", "riddle", (s) => s.replace("}, nil, handle)", "}, nil, answer)"), "handler-missing"],
    ["RegisterRoom outside init", "door", (s) => s.replace("func init(cur realm) {", "func Setup(cur realm) {"), "register-init"],
    ["no RegisterRoom", "door", (s) => s.replace("world.RegisterRoom(cross(cur), ", "_ = ("), "register"],
    ["a scene the world refuses", "door", (s) => withScene(s, "bg=stone;prop=nonsense@1,1"), "scene"],
    ["a verb that is not a word", "door", (s) => s.replace('Verbs: "go,unlock,open,lift"', 'Verbs: "go,Unlock"'), "verb"],
    ["a gate without go in Verbs", "door", (s) => s.replace('Verbs: "go,unlock,open,lift"', 'Verbs: "unlock,open,lift"'), "gate-go"],
    ["a gate on an abbreviation", "door", (s) => s.replace('Exit: "north"', 'Exit: "n"'), "gate-exit"],
    ["an article for an item kind", "door", (s) => s.replace('Give("key", "iron key"', 'Give("a", "iron key"'), "give-kind"],
    ["a flag key that is not a word", "door", (s) => s.replace('Set("found", "1")', 'Set("Found It", "1")'), "flag-key"],
    ["a package var the handler writes", "door", (s) => s.replace("func handle(cur realm, ctx kit.Ctx) kit.Reply {\n\tkit.Check(ctx, cur)\n", "var lifts int\n\nfunc handle(cur realm, ctx kit.Ctx) kit.Reply {\n\tkit.Check(ctx, cur)\n\tlifts++\n"), "visitor-pays"],
    ["a package var the owner can change", "door", (s) => s.replace("func handle(cur realm, ctx kit.Ctx) kit.Reply {\n\tkit.Check(ctx, cur)\n", "var hint = \"rug\"\n\nfunc SetHint(cur realm, h string) { hint = h }\n\nfunc handle(cur realm, ctx kit.Ctx) kit.Reply {\n\tkit.Check(ctx, cur)\n\tif ctx.Is(\"look\", hint) {\n\t\treturn kit.Say(hint)\n\t}\n"), "owner-can-change"],
    ["a template kept in a package var", "riddle", (s) => `${s}\nvar shared = templates.Riddle{Prop: "book", Text: "?", Answers: []string{"a"}}\n`, "template-var"],
    ["a riddle with no answers", "riddle", (s) => s.replace(/Answers:\s+\[\]string\{[^}]*\}/u, "Answers: []string{}"), "riddle-answers"],
    ["a lock of 9 digits", "lock", (s) => s.replace(/Digits:\s+\d+/u, "Digits: 9"), "lock-digits"],
    ["an import it does not use", "scenery", (s) => s.replace('import (\n', 'import (\n\t"strings"\n'), "unused-import"],
    ["another owner", "door", (s) => s.replace("Owner: cur.Previous().Address()", `Owner: "${OTHER}"`), "owner"],
  ];
  for (const [what, id, edit, rule] of cases) {
    it(`flags ${what} (${rule})`, () => {
      expect(rules(draft(id, edit))).toContain(rule);
    });
  }

  it("flags a package named for another path", () => {
    const t = templateById("door");
    if (!t) throw new Error("door");
    const path = roomPath(ME, "cellar");
    expect(rules(lintRoom(packageFiles(path, withPackage(t.source("cellar"), "attic")), { path, signer: ME }))).toContain("package-name");
  });

  it("flags an address namespace that is not the signer's", () => {
    const t = templateById("scenery");
    if (!t) throw new Error("scenery");
    const path = roomPath(OTHER, "garden");
    expect(rules(lintRoom(packageFiles(path, t.source("garden")), { path, signer: ME }))).toContain("namespace");
  });

  it("points at the line it means", () => {
    const r = draft("door", (s) => s.replace('Exit: "north"', 'Exit: "n"'));
    const f = r.findings.find((x) => x.rule === "gate-exit");
    const src = templateById("door")?.source("cellar") ?? "";
    expect(f?.line).toBe(src.split("\n").findIndex((l) => l.includes('Exit: "north"')) + 1);
    expect(f?.file).toBe("cellar.gno");
  });
});

describe("the room lint on writes to one element of a fixed-size array (visitor-pays)", () => {
  // A room whose handler runs `write`, with `decl` at package level, `fill`
  // at the top of init and `extra` after the handler. What each costs on gno
  // 1.8.1 is in docs/annex.md (filetests and a local gnodev).
  function tiles(decl: string, fill: string, write: string, extra = ""): LintReport {
    const src = `package tiles

import (
\t"gno.land/p/nym-warren001/kit/v1"
\tworld "gno.land/r/nym-warren001/world/v1"
)

${decl}

func init(cur realm) {
${fill}
\tworld.RegisterRoom(cross(cur), kit.Spec{Owner: cur.Previous().Address(), Title: "Tiles", Verbs: "paint"}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
\tkit.Check(ctx, cur)
\tif ctx.Verb == "paint" {
\t\t${write}
\t\treturn kit.Say("Painted.")
\t}
\treturn kit.Unknown(ctx)
}
${extra}`;
    const path = roomPath(ME, "tiles");
    return lintRoom(packageFiles(path, src), { path, signer: ME });
  }
  const pays = (r: LintReport): string | undefined => r.findings.find((f) => f.rule === "visitor-pays")?.message;
  const fillAll = "\tfor i := range t {\n\t\tt[i] = t[0]\n\t}";

  // stores 0 bytes: a number or a bool, written in place, in an array init has written
  const free: [string, string, string, string][] = [
    ["a byte array filled in a range loop, as the mural", "const (\n\tWide = 32\n\tHigh = 7\n)\n\nvar t [Wide * High]byte", fillAll, "t[int(ctx.Height)%(Wide*High)] = 'r'"],
    ["an int array, one element set in init", "var t [8]int", "\tt[0] = 1", "t[ctx.Height%8] = int(ctx.Height)"],
    ["an int added to and counted up", "var t [8]int", "\tt[0] = 1", "t[1] += 5\n\t\tt[2]++"],
    ["bools", "var t [8]bool", "\tt[0] = false", "t[1] = !t[1]"],
    ["every other size of number", "var t [8]int8\nvar u [8]uint64\nvar r [8]rune\nvar f [4]float32\nvar g [4]float64\nvar h [4]uint16", "\tt[0], u[0], r[0], f[0], g[0], h[0] = 1, 1, 1, 1, 1, 1", "t[1], u[1], r[1], f[1], g[1], h[1] = -128, 1<<63, 'x', 2.5, 1e300, 65535"],
    ["a named byte, a named array and an alias", "type Shade byte\ntype Row [8]Shade\ntype Score = int64\n\nvar t Row\nvar s [4]Score", "\tt[0] = 1\n\ts[0] = 1", "t[1] = Shade(ctx.Height)\n\t\ts[1] = Score(ctx.Height)"],
    ["an array from a composite literal", "var t = [3]int{1, 2, 3}", "\tt[0] = 0", "t[1] = 7"],
  ];
  for (const [what, decl, fill, write] of free) {
    it(`passes ${what}`, () => {
      const r = tiles(decl, fill, write);
      expect(rules(r)).toEqual([]);
    });
  }

  // can store bytes, or the lint cannot tell: flagged, with the reason
  const paid: [string, string, string, string, string, RegExp][] = [
    ["strings, which keep their length (alcoves, bounty)", "var t [4]string", fillAll, "t[1] = ctx.Raw", "", /element type is string/u],
    ["a slice", "var t = make([]byte, 8)", "", "t[1] = 1", "", /Keep per-player state in flags \(Set\) and shared state in the scene \(Show\)\.$/u],
    ["a map", "var t = map[string]int{}", "", "t[ctx.Name] = 1", "", /\(Show\)\.$/u],
    ["pointers", "var t [4]*int", "", "t[1] = new(int)", "", /element type is \*int/u],
    ["interfaces", "var t [4]any", "", "t[1] = 1", "", /element type is any/u],
    ["structs", "type pair struct{ a int }\n\nvar t [4]pair", "\tt[0].a = 1", "t[1].a = 1", "", /\(Show\)\.$/u],
    ["arrays of arrays", "var t [4][8]byte", "\tfor i := range t {\n\t\tt[i][0] = 1\n\t}", "t[1][2] = 1", "", /\(Show\)\.$/u],
    ["the whole array", "var t [8]byte", fillAll, "t = [8]byte{1}", "", /\(Show\)\.$/u],
    ["byte when the package declares byte as a string", "type byte string\n\nvar t [4]byte", fillAll, "t[1] = \"x\"", "", /element type is string/u],
    ["an array init never writes", "var t [8]int", "", "t[1] = 1", "", /init does not write t first/u],
    ["an array init writes only in an if", "var t [8]int", "\tif ctx := 1; ctx > 0 {\n\t\tt[0] = 1\n\t}", "t[1] = 1", "", /init does not write t first/u],
    ["an array init writes after a return it may take", "var t [8]int", "\tif world.RoomOwner(cur.PkgPath()) != \"\" {\n\t\treturn\n\t}\n\tt[0] = 1", "t[1] = 1", "", /init does not write t first/u],
    ["an array init writes in a counted loop", "var t [8]int", "\tfor i := 0; i < 8; i++ {\n\t\tt[i] = 1\n\t}", "t[1] = 1", "", /init does not write t first/u],
    ["a package that changes other state too", "var t [8]int\nvar motto string", "\tt[0] = 1", "t[1] = 1", "\nfunc SetMotto(cur realm, m string) { motto = m }\n", /SetMotto changes motto, which can make objects/u],
    ["a package that calls a method of a package variable", "var t [8]int\nvar names strings.Builder", "\tt[0] = 1", "t[1] = 1", "\nfunc note(s string) { names.WriteString(s) }\n", /note reaches names through a method or a pointer/u],
    ["a package that keeps a function in a variable", "var t [8]int\nvar later = func() {}", "\tt[0] = 1", "t[1] = 1", "", /a package variable holds a function/u],
  ];
  for (const [what, decl, fill, write, extra, why] of paid) {
    it(`flags ${what}`, () => {
      const r = tiles(decl, fill, write, extra);
      expect(rules(r)).toContain("visitor-pays");
      expect(pays(r)).toMatch(why);
    });
  }

  it("still reports an exported function that writes the array the handler reads (owner-can-change)", () => {
    const r = tiles("var t [8]byte", fillAll, "_ = t[1]", "\nfunc Repaint(cur realm, i int, b byte) { t[i] = b }\n");
    expect(rules(r)).toEqual(["owner-can-change"]);
  });
});

describe("the files the Workshop writes", () => {
  it("names the package after the path, as the chain requires", () => {
    expect(roomPath(ME, "cellar")).toBe(`gno.land/r/${ME}/cellar/v1`);
    expect(packageName(`gno.land/r/${ME}/cellar/v1`)).toBe("cellar");
    expect(packageName("gno.land/r/alice/rooms/attic")).toBe("attic");
    expect(splitRoomPath("gno.land/r/alice/attic/v2")).toEqual({ namespace: "alice", name: "attic", version: "v2" });
    expect(splitRoomPath("gno.land/p/alice/attic")).toBeNull();
  });

  it("refuses the paths the chain refuses", () => {
    expect(pathProblem(`gno.land/r/${ME}/cellar/v1`)).toBe("");
    expect(pathProblem("gno.land/r/alice/my_room/v1")).toBe("");
    expect(pathProblem("gno.land/p/alice/cellar/v1")).toContain("realm");
    expect(pathProblem("gno.land/r/alice")).toContain("namespace and a name");
    expect(pathProblem("gno.land/r/Alice/cellar/v1")).toContain("not a path element");
    expect(pathProblem("gno.land/r/alice/my-room/v1")).toContain("package name");
    expect(pathProblem("gno.land/r/alice/x/v1")).toContain("package name");
    expect(pathProblem("gno.land/r/alice/cellar/v1/v2")).toContain("two versions");
    expect(pathProblem("gno.land/r/alice/cellar_test")).toContain("_test");
    expect(pathProblem(`gno.land/r/alice/${"a".repeat(260)}`)).toContain("256");
  });

  it("writes gnomod.toml and the room's one file", () => {
    const path = roomPath(ME, "cellar");
    expect(modFile(path)).toBe(`module = "${path}"\ngno = "0.9"\n`);
    const files = packageFiles(path, "package cellar\n");
    expect(files.map((f) => f.name)).toEqual(["gnomod.toml", "cellar.gno"]);
    expect(sourceBytes([...files, { name: "x_test.gno", body: "123" }, { name: "é.gno", body: "é" }])).toBe("package cellar\n".length + 2);
  });

  it("every template's files reach the deploy message sorted by name, whatever order the Workshop holds them in", () => {
    // the chain refuses unsorted files: "cellar.gno" and "garden.gno" sort before "gnomod.toml"
    for (const t of TEMPLATES) {
      const path = roomPath(ME, t.name);
      const files = packageFiles(path, t.source(t.name));
      expect(files.map((f) => f.name), t.id).toEqual(["gnomod.toml", `${t.name}.gno`]);
      const m = addPackageMessage(ME, path, t.name, files, "1000000ugnot");
      if (m.type !== "/vm.m_addpkg") throw new Error(m.type);
      const sent = m.value.package.files.map((f) => f.name);
      expect(sent, t.id).toEqual([...sent].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
      expect(sent, t.id).toHaveLength(2);
    }
    const first = addPackageMessage(ME, roomPath(ME, "cellar"), "cellar", packageFiles(roomPath(ME, "cellar"), "package cellar\n"), "1ugnot");
    expect(first.type === "/vm.m_addpkg" ? first.value.package.files.map((f) => f.name) : []).toEqual(["cellar.gno", "gnomod.toml"]);
  });

  it("edits the Scene literal in place, and nothing else", () => {
    const src = 'package a\n\nvar x = kit.Spec{\n\tTitle: "Scene: \\"no\\"",\n\tScene: "bg=stone",\n}\n';
    expect(sceneOf(src)?.value).toBe("bg=stone");
    const out = withScene(src, 'bg=brick;floor=wood;prop=chest@3,4');
    expect(out).toBe(src.replace('Scene: "bg=stone"', 'Scene: "bg=brick;floor=wood;prop=chest@3,4"'));
    expect(sceneOf(out)?.value).toBe("bg=brick;floor=wood;prop=chest@3,4");
    // a scene built from parts is not one literal: the sketch leaves it alone
    const built = 'package a\nvar s = kit.Spec{Scene: base + ";floor=wood"}\n';
    expect(sceneOf(built)).toBeNull();
    expect(withScene(built, "bg=stone")).toBe(built);
    expect(withPackage("// x\npackage cellar\n", "attic")).toBe("// x\npackage attic\n");
  });
});

/** A KeyValueStore in memory. */
function memory(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}

describe("a resubmission (one line changes, and the page says so)", () => {
  const path = roomPath(ME, "cellar");
  const files = packageFiles(path, templateById("door")?.source("cellar") ?? "");

  it("marks a body with // resubmitted N, replacing an old mark", () => {
    expect(resubmitCount("package a\n")).toBe(0);
    const once = withResubmitMark("package a\n", 1);
    expect(once).toBe("package a\n\n// resubmitted 1\n");
    expect(resubmitCount(once)).toBe(1);
    expect(withResubmitMark(once, 2)).toBe("package a\n\n// resubmitted 2\n");
  });

  it("sends new bytes unchanged", async () => {
    const p = await prepare(files, "cellar.gno", null);
    expect(p.mark).toBeNull();
    expect(p.files).toEqual(files);
    expect(p.fingerprint).toBe(await fingerprint(files));
  });

  it("changes one line of the room's file when the same bytes went to that path before", async () => {
    const s = memory();
    const first = await prepare(files, "cellar.gno", null);
    remember({ chainId: "dev", path, creator: ME, hash: "aGFzaA==", height: 10, at: 1, fingerprint: first.fingerprint }, s);
    const again = await prepare(files, "cellar.gno", submissionAt("dev", path, s));
    expect(again.mark).toBe(1);
    expect(again.fingerprint).not.toBe(first.fingerprint);
    // gnomod.toml is untouched, and the room's file differs only by the trailing mark
    expect(again.files[0]).toEqual(files[0]);
    const before = files[1]?.body ?? "";
    const after = again.files[1]?.body ?? "";
    expect(after.startsWith(before.trimEnd())).toBe(true);
    expect(after.slice(before.trimEnd().length)).toBe("\n\n// resubmitted 1\n");
    // and a third time, the next number
    remember({ chainId: "dev", path, creator: ME, hash: "aGFzaDI=", height: 11, at: 2, fingerprint: again.fingerprint }, s);
    const third = await prepare(again.files, "cellar.gno", submissionAt("dev", path, s));
    expect(third.mark).toBe(2);
    expect(third.files[1]?.body.endsWith("\n\n// resubmitted 2\n")).toBe(true);
  });

  it("fingerprints by content, whatever the order of the files", async () => {
    const a = files.at(0);
    const b = files.at(1);
    if (!a || !b) throw new Error("files");
    expect(await fingerprint([b, a])).toBe(await fingerprint([a, b]));
    expect(await fingerprint([a, { name: b.name, body: `${b.body} ` }])).not.toBe(await fingerprint([a, b]));
  });

  it("remembers submissions per network, newest first, and ignores junk in storage", () => {
    const s = memory();
    remember({ chainId: "dev", path, creator: ME, hash: "a", height: 1, at: 1, fingerprint: "f1" }, s);
    remember({ chainId: "dev", path: roomPath(ME, "vault"), creator: ME, hash: "b", height: 2, at: 2, fingerprint: "f2" }, s);
    remember({ chainId: "onyx-1", path, creator: ME, hash: "c", height: 3, at: 3, fingerprint: "f3" }, s);
    expect(submissions("dev", s).map((x) => x.hash)).toEqual(["b", "a"]);
    expect(submissionAt("onyx-1", path, s)?.fingerprints).toEqual(["f3"]);
    s.data.set("warren.workshop.v1", JSON.stringify({ x: { chainId: "dev", path: 1 }, y: "nope" }));
    expect(submissions("dev", s)).toEqual([]);
    s.data.set("warren.workshop.v1", "{not json");
    expect(submissions("dev", s)).toEqual([]);
    expect(submissions("dev", null)).toEqual([]);
  });
});

describe("a package's status (vm/qpkgmeta_json)", () => {
  const meta = (o: Record<string, unknown>): string => JSON.stringify({ path: "gno.land/r/a/b/v1", creator: ME, height: 5, max_deposit: "6000000ugnot", reason: "", pending: false, ...o });

  it("reads the chain's answer, and refuses anything else", () => {
    expect(parsePkgMeta(meta({ status: "inert", reason: "awaiting review" }))).toMatchObject({ status: "inert", reason: "awaiting review", height: 5, maxDeposit: "6000000ugnot" });
    expect(() => parsePkgMeta(meta({ status: "gone" }))).toThrow();
    expect(() => parsePkgMeta("[]")).toThrow();
    expect(() => parsePkgMeta("not json")).toThrow();
  });

  it("tells submitted, in review, live, dropped and someone else's apart", () => {
    expect(phaseOf(null, ME).phase).toBe("submitted");
    expect(phaseOf(parsePkgMeta(meta({ status: "inert", reason: "awaiting review" })), ME)).toMatchObject({ phase: "review", label: "In review" });
    expect(phaseOf(parsePkgMeta(meta({ status: "inert" })), ME).detail).toContain("6000000ugnot");
    expect(phaseOf(parsePkgMeta(meta({ status: "live" })), ME)).toMatchObject({ phase: "live", label: "Live" });
    expect(phaseOf(parsePkgMeta(meta({ status: "absent", creator: "" })), ME)).toMatchObject({ phase: "dropped", label: "Dropped" });
    expect(phaseOf(parsePkgMeta(meta({ status: "live", creator: OTHER })), ME).phase).toBe("taken");
  });
});

describe("the deploy's numbers (tools/deploy.sh's rules)", () => {
  it("caps the deposit at 1.5x the simulation, with the floor where packages are parked", () => {
    expect(depositCap({ simulated: 1_000_000n, sourceBytes: 3000, parks: false })).toBe(1_500_000n);
    expect(depositCap({ simulated: 1_000_000n, sourceBytes: 3000, parks: true })).toBe(DEPOSIT_FLOOR_UGNOT);
    expect(depositCap({ simulated: 1_000_000n, sourceBytes: 20_000, parks: true })).toBe(8_000_000n);
    expect(depositCap({ simulated: 10_000_000n, sourceBytes: 3000, parks: true })).toBe(15_000_000n);
    expect(depositCap({ simulated: null, sourceBytes: 3000, parks: false })).toBe(DEPOSIT_FLOOR_UGNOT);
  });

  it("sizes gas at 1.3x and the fee at the chain's price, never below 1 ugnot per 1000 gas", () => {
    expect(deployGas(10_000_000n)).toBe(13_000_000n);
    expect(deployGas(7n)).toBe(10n);
    expect(deployGas(null)).toBe(GAS_ESTIMATE);
    expect(deployFee(13_000_000n, null)).toBe(13_000n);
    expect(deployFee(13_000_000n, { gas: 1000n, amount: 1n })).toBe(13_000n);
    expect(deployFee(13_000_000n, { gas: 100n, amount: 1n })).toBe(130_000n);
    expect(deployFee(13_000_001n, { gas: 0n, amount: 1n })).toBe(13_001n);
  });

  it("fills the gnokey command with them", () => {
    const parts = { path: roomPath(ME, "cellar"), dir: ".", gas: 13_000_000n, fee: 13_000n, deposit: 1_500_000n, chainId: "dev", remote: "http://127.0.0.1:26657" };
    const sim = deployCommand({ ...parts, simulateOnly: true });
    expect(sim).toBe(`gnokey maketx addpkg -pkgpath gno.land/r/${ME}/cellar/v1 -pkgdir . -gas-wanted 13000000 -gas-fee 13000ugnot -max-deposit 1500000ugnot -broadcast -simulate only -chainid dev -remote http://127.0.0.1:26657 YOUR_KEY`);
    expect(deployCommand({ ...parts, simulateOnly: false })).not.toContain("-simulate");
    expect(amountText(1_350_000n)).toBe("1.35");
    expect(amountText(5_000_000n)).toBe("5");
    expect(amountText(1n)).toBe("0.000001");
  });
});

/** An Rpc that answers abci queries from a table (and records them). */
function fakeRpc(answer: (path: string, data: string) => string | Error): Rpc & { asked: string[] } {
  const asked: string[] = [];
  const dec = new TextDecoder();
  return {
    asked,
    abciQuery(path: string, data: Uint8Array) {
      const d = dec.decode(data);
      asked.push(`${path} ${d}`);
      const a = answer(path, d);
      return a instanceof Error ? Promise.reject(a) : Promise.resolve({ data: new TextEncoder().encode(a), height: 1 });
    },
  };
}

describe("what the Workshop asks the chain (read-only)", () => {
  it("reads a package's status and its files", async () => {
    const rpc = fakeRpc((p, d) => {
      if (p === "vm/qpkgmeta_json") return JSON.stringify({ path: d, status: "live", creator: ME, height: 3 });
      if (d === "gno.land/r/a/b/v1") return "gnomod.toml\nb.gno\n../x\n";
      return `body of ${d}`;
    });
    expect((await pkgMeta(rpc, "gno.land/r/a/b/v1")).status).toBe("live");
    const files = await remoteFiles(rpc, "gno.land/r/a/b/v1");
    expect(files).toEqual([{ name: "gnomod.toml", body: "body of gno.land/r/a/b/v1/gnomod.toml" }, { name: "b.gno", body: "body of gno.land/r/a/b/v1/b.gno" }]);
    await expect(pkgMeta(rpc, 'gno.land/r/a")')).rejects.toThrow(RangeError);
  });

  it("reads no files where nothing is deployed", async () => {
    const rpc = fakeRpc(() => new ReadError("invalid package path", "/vm.InvalidPkgPathError", "", false));
    expect(await remoteFiles(rpc, "gno.land/r/a/b/v1")).toEqual([]);
    const gnodev = fakeRpc(() => new ReadError("not available", "/vm.InvalidPackageError", 'package "gno.land/r/a/b/v1" is not available', false));
    expect(await remoteFiles(gnodev, "gno.land/r/a/b/v1")).toEqual([]);
    const down = fakeRpc(() => new ReadError("fetch failed", "", "", true));
    await expect(remoteFiles(down, "gno.land/r/a/b/v1")).rejects.toThrow();
  });

  it("asks r/sys/names and r/sys/cla with validated values only, and reads a missing realm as no check", async () => {
    const rpc = fakeRpc((p, d) => (d.includes("names.") ? "(true bool)" : d.includes("cla.") ? "(false bool)" : p));
    expect(await mayDeployTo(rpc, ME, "alice")).toBe(true);
    expect(await claSigned(rpc, ME)).toBe(false);
    expect(rpc.asked).toEqual([
      `vm/qeval gno.land/r/sys/names.IsAuthorizedAddressForNamespace("${ME}", "alice")`,
      `vm/qeval gno.land/r/sys/cla.HasValidSignature("${ME}")`,
    ]);
    await expect(mayDeployTo(rpc, ME, 'a", "b')).rejects.toThrow(RangeError);
    await expect(claSigned(rpc, "g1nope")).rejects.toThrow(RangeError);
    const absent = fakeRpc(() => new ReadError("unknown package", "/vm.InvalidPkgPathError", "", false));
    expect(await claSigned(absent, ME)).toBeNull();
    const down = fakeRpc(() => new ReadError("fetch failed", "", "", true));
    await expect(claSigned(down, ME)).rejects.toThrow();
  });

  it("reads the submission policy", async () => {
    expect(await submissionPolicy(fakeRpc(() => '"inert"'))).toBe("inert");
    expect(await submissionPolicy(fakeRpc(() => ""))).toBeNull();
    expect(await submissionPolicy(fakeRpc(() => new Error("x")))).toBeNull();
  });
});

describe("the dig step's open rooms", () => {
  it("are the Portal Hall by its reserved slug, then its two wings by package path, each a package in gno/", async () => {
    const { DIG_FROM, PORTAL_HALL } = await import("../src/build/Watch.tsx");
    expect(DIG_FROM.map((f) => f.ref)).toEqual([
      PORTAL_HALL,
      "gno.land/r/nym-warren001/rooms/eastwing/v1",
      "gno.land/r/nym-warren001/rooms/westwing/v1",
    ]);
    for (const f of DIG_FROM.slice(1)) {
      const dir = join(GNO, f.ref.slice("gno.land/r/nym-warren001/".length));
      expect(existsSync(join(dir, "gnomod.toml")), dir).toBe(true);
      expect(readFileSync(join(dir, "gnomod.toml"), "utf8")).toContain(f.ref);
    }
  });
});
