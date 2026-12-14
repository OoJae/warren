// The room lint (docs/design-web.md §1.3): what the chain, the world, the
// kit and the templates would refuse or quietly get wrong, read from a
// room's source before it is deployed, and from a deployed room's source on
// its page. Every rule names where it comes from; a rule that only advises
// says so (a warning or a note). It reads text: it cannot prove a room
// safe, only catch what the rules it knows can see.

import { validState, validate as sceneProblem } from "../scene/scene.ts";
import { KIT_PATH, TEMPLATES_PATH, WORLD_PATH, isAddressNamespace, packageName, pathProblem, splitRoomPath, type MemFile } from "./files.ts";
import { type FuncDecl, type GoFile, type Node, type Tok, type ValueDecl, at, closing, exprEnd, isKeyword, parseNode, readFile, splitTop, textOf } from "./gosrc.ts";

export type Severity = "error" | "warning" | "note";

export interface Finding {
  readonly severity: Severity;
  /** a stable id, for tests and for telling findings apart */
  readonly rule: string;
  readonly message: string;
  readonly file: string;
  /** 1-based; 0 when the finding is about the package as a whole */
  readonly line: number;
  /** where the rule comes from */
  readonly cite: string;
}

export interface LintOptions {
  readonly path: string;
  /** who signs the addpkg (the Workshop), or the room's owner (a deployed room) */
  readonly signer?: string | null;
  /** a deployed room: leave out what only matters before a deploy */
  readonly deployed?: boolean;
}

export interface RoomSpec {
  readonly title: string | null;
  readonly blurb: string | null;
  readonly scene: string | null;
  readonly verbs: readonly string[] | null;
}

export interface LintReport {
  readonly findings: readonly Finding[];
  readonly errors: number;
  readonly warnings: number;
  readonly spec: RoomSpec | null;
  /** the room has a handler or a describe func (registers unlisted); null when it could not tell */
  readonly code: boolean | null;
}

const CITE = {
  chain: "the chain's package rules",
  world: "the world's RegisterRoom",
  spec: "the world's room spec checks",
  check: "kit.Check: every handler and describe func calls it first",
  core11: "design-core §11, room handlers",
  deputy: "design-core §12, confused deputy",
  steward1: "stewards' checklist 1: public, stays as read",
  steward2: "stewards' checklist 2: visitors pay for nothing",
  steward4: "stewards' checklist 4: nothing the owner can change later",
  validate: "kit.Validate",
  templates: "templates README",
  cheap: "README, Keep it cheap",
  go: "the Go spec",
  names: "gno.land/r/sys/names",
  dig: "the world's Dig",
} as const;

const enc = new TextEncoder();
const bytes = (s: string): number => enc.encode(s).length;

/** kit.IsWord: 1..max bytes of [a-z0-9_-], starting with a letter or digit. */
export function isWord(s: string, max: number): boolean {
  return s.length >= 1 && s.length <= max && /^[a-z0-9][a-z0-9_-]*$/u.test(s);
}

/** templates' exitWord: a word of at most 16 bytes, never an abbreviation the world spells out. */
export function exitWord(s: string): boolean {
  return !["n", "s", "e", "w", "ne", "nw", "se", "sw", "u", "d"].includes(s) && isWord(s, 16);
}

/** Whether kit.Clean(s, max) returns s unchanged: no controls, bidi overrides or outer spaces, at most max bytes. */
export function isClean(s: string, max: number): boolean {
  if (bytes(s) > max || s.trim() !== s) return false;
  for (const ch of s) {
    const r = ch.codePointAt(0) ?? 0;
    if (r < 0x20 || (r >= 0x7f && r < 0xa0) || (r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) || r === 0xfeff) return false;
  }
  return true;
}

/** The world's visibleTitle: a letter or digit somewhere. */
const visible = (s: string): boolean => /[\p{L}\p{Nd}]/u.test(s);

const ASSIGN = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>=", "&^=", "++", "--"]);
const GATES = new Set(["Door", "ItemGate", "Lock"]);
const TEMPLATE_TYPES = new Set(["Door", "ItemGate", "Container", "Riddle", "Dialogue", "Lock"]);

interface Facts {
  /** package variables assigned, with the first line */
  readonly writes: Map<string, number>;
  /** of those, the ones assigned as v[i] (one index, nothing after it), with the first line */
  readonly inPlace: Map<string, number>;
  /** and the ones changed any other way (v = …, v.f = …, v[i][j] = …, delete(v, k)), with the first line */
  readonly others: Map<string, number>;
  /** package variables whose methods it calls (v.f(…)) or whose address it takes (&v), with the first line */
  readonly escapes: Map<string, number>;
  readonly reads: Set<string>;
  /** package functions called */
  readonly calls: Set<string>;
  /** pkg.Func calls through an import, e.g. "world.UpdateRoom" */
  readonly selCalls: Map<string, number>;
}

/** Where the statement holding toks[j] starts (after ; { } or a case's colon). */
function statementStart(toks: readonly Tok[], from: number, j: number): number {
  let depth = 0;
  let k = j - 1;
  for (; k > from; k--) {
    const t = at(toks, k);
    if (t?.k !== "op") continue;
    if (t.text === ")" || t.text === "]") depth++;
    else if (t.text === "(" || t.text === "[") {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && (t.text === ";" || t.text === "{" || t.text === "}" || t.text === ":")) break;
  }
  return k + 1;
}

function facts(f: FuncDecl, pkgVars: ReadonlySet<string>, funcs: ReadonlySet<string>): Facts {
  const out: Facts = { writes: new Map(), inPlace: new Map(), others: new Map(), escapes: new Map(), reads: new Set(), calls: new Set(), selCalls: new Map() };
  const first = (m: Map<string, number>, v: string, line: number): void => {
    if (!m.has(v)) m.set(v, line);
  };
  if (!f.body) return out;
  const { toks } = f;
  const [open, close] = f.body;
  const locals = new Set(f.params.map((p) => p.name));
  for (let j = open + 1; j < close; j++) {
    const t = at(toks, j);
    if (t?.k === "op" && t.text === ":=") {
      const s = statementStart(toks, open, j);
      for (const [a, b] of splitTop(toks, s, j, ",")) {
        let a2 = a;
        while (a2 < b && at(toks, a2)?.k === "ident" && isKeyword(at(toks, a2)?.text ?? "")) a2++;
        const id = at(toks, a2);
        if (b - a2 === 1 && id?.k === "ident") locals.add(id.text);
      }
    } else if (t?.k === "ident" && t.text === "var") {
      for (let k = j + 1; k < close; k++) {
        const x = at(toks, k);
        if (x?.k === "ident") locals.add(x.text);
        if (at(toks, k + 1)?.text !== ",") break;
        k++;
      }
    } else if (t?.k === "ident" && t.text === "func" && at(toks, j + 1)?.text === "(") {
      // a function literal's parameters are its own
      const end = closing(toks, j + 1);
      for (const [a] of splitTop(toks, j + 2, end, ",")) {
        const x = at(toks, a);
        if (x?.k === "ident") locals.add(x.text);
      }
    }
  }
  for (let j = open + 1; j < close; j++) {
    const t = at(toks, j);
    if (!t) continue;
    const prev = at(toks, j - 1);
    const afterDot = prev?.k === "op" && prev.text === ".";
    if (t.k === "op" && ASSIGN.has(t.text)) {
      const s = statementStart(toks, open, j);
      if (at(toks, s)?.text === "var" || at(toks, s)?.text === "const") continue;
      for (const [a, b] of splitTop(toks, s, j, ",")) {
        let a2 = a;
        while (a2 < b && at(toks, a2)?.k === "ident" && isKeyword(at(toks, a2)?.text ?? "")) a2++;
        const root = at(toks, a2);
        if (root?.k === "ident" && pkgVars.has(root.text) && !locals.has(root.text)) {
          first(out.writes, root.text, root.line);
          first(isElementWrite(toks, a2, b) ? out.inPlace : out.others, root.text, root.line);
        }
      }
      continue;
    }
    if (t.k !== "ident" || afterDot) continue;
    const next = at(toks, j + 1);
    if ((t.text === "delete" || t.text === "clear") && next?.text === "(") {
      const target = at(toks, j + 2);
      if (target?.k === "ident" && pkgVars.has(target.text) && !locals.has(target.text)) {
        first(out.writes, target.text, target.line);
        first(out.others, target.text, target.line);
      }
    }
    if (pkgVars.has(t.text) && !locals.has(t.text)) {
      const method = next?.text === "." && at(toks, j + 2)?.k === "ident" && at(toks, j + 3)?.text === "(";
      // &v, never a & v: a unary & follows no operand
      const before = at(toks, j - 2);
      const unary = prev?.text === "&" && !(before && (before.k === "num" || before.k === "str" || before.k === "char" || (before.k === "ident" && !isKeyword(before.text)) || [")", "]", "}"].includes(before.text)));
      if (method || unary) first(out.escapes, t.text, t.line);
    }
    if (pkgVars.has(t.text) && !locals.has(t.text) && next?.text !== ":") out.reads.add(t.text);
    if (next?.text === "(" && funcs.has(t.text) && !locals.has(t.text)) out.calls.add(t.text);
    if (next?.text === "." && at(toks, j + 2)?.k === "ident" && at(toks, j + 3)?.text === "(") {
      const key = `${t.text}.${at(toks, j + 2)?.text ?? ""}`;
      if (!out.selCalls.has(key)) out.selCalls.set(key, t.line);
    }
  }
  return out;
}

/** Every package function reachable from `roots` (themselves included). */
function reach(roots: readonly string[], facts: ReadonlyMap<string, Facts>): Set<string> {
  const seen = new Set<string>();
  const todo = [...roots];
  while (todo.length > 0) {
    const f = todo.pop();
    if (f === undefined || seen.has(f) || !facts.has(f)) continue;
    seen.add(f);
    for (const c of facts.get(f)?.calls ?? []) todo.push(c);
  }
  return seen;
}

// --- writes in place ---------------------------------------------------------
// Measured on gno 1.8.1 (filetests' Storage lines and a local gnodev, see
// docs/annex.md): writing one element of a package-level array of numbers or
// bools stores 0 bytes, whatever the value, because gno keeps each element in
// a fixed 8 bytes (a byte array's in 1). What is around it is not fixed. An
// object saved once, when it was made, stores 5 bytes more the first time it
// is saved again (its ModTime and last size): a write to an array that init
// never wrote costs the first player 10 bytes (the array and its holder),
// while one that init wrote was saved again at the deploy. And an object's
// ModTime is the realm's object counter, a varint: once new objects push the
// counter past 127 (or 16,383), the next write in place stores a byte or two
// more. Strings change size, and slices, maps, pointers, interfaces, structs
// and whole-array assignments make objects. So a visitor's write in place
// passes only in a package whose every write the lint can see is one.

/** Element types gno stores at a fixed size whatever the value. (gno has no uintptr or complex numbers.) */
const FIXED_SCALARS = new Set(["bool", "byte", "rune", "int", "int8", "int16", "int32", "int64", "uint", "uint8", "uint16", "uint32", "uint64", "float32", "float64"]);

/** v[i] = …: one index and nothing after it. toks[a] is v; the assignment's left side ends at b. */
function isElementWrite(toks: readonly Tok[], a: number, b: number): boolean {
  return at(toks, a + 1)?.text === "[" && closing(toks, a + 1) === b - 1;
}

/** The package's type declarations, by name: the tokens of the type each is declared as (generic ones left out). */
function typeDecls(parsed: readonly GoFile[]): Map<string, readonly Tok[]> {
  const out = new Map<string, readonly Tok[]>();
  for (const { toks } of parsed) {
    let depth = 0;
    for (let i = 0; i < toks.length; i++) {
      const t = at(toks, i);
      if (t?.k === "op" && t.text === "{") depth++;
      else if (t?.k === "op" && t.text === "}") depth--;
      if (depth !== 0 || t?.k !== "ident" || t.text !== "type") continue;
      const specs: [number, number][] = [];
      if (at(toks, i + 1)?.text === "(") {
        const end = closing(toks, i + 1);
        specs.push(...splitTop(toks, i + 2, end, ";"));
        i = end;
      } else {
        const end = statementEnd(toks, i + 1, toks.length);
        specs.push([i + 1, end]);
        i = end;
      }
      for (const [a, b] of specs) {
        const name = at(toks, a);
        if (name?.k !== "ident") continue;
        let s = a + 1;
        if (at(toks, s)?.text === "=") s++;
        else if (at(toks, s)?.text === "[") {
          // type T[P any] …: type parameters, not an array's length
          const inner = toks.slice(s + 1, closing(toks, s));
          if (inner.some((x, k) => x.text === "," || (x.k === "ident" && at(inner, k + 1)?.k === "ident"))) continue;
        }
        out.set(name.text, toks.slice(s, b));
      }
    }
  }
  return out;
}

/** A type's tokens, a name the package declares followed to what it is declared as (8 steps at most). */
function resolveType(type: readonly Tok[], decls: ReadonlyMap<string, readonly Tok[]>): readonly Tok[] {
  let t = type;
  for (let n = 0; n < 8 && t.length === 1; n++) {
    const d = decls.get(at(t, 0)?.text ?? "");
    if (!d) break;
    t = d;
  }
  return t;
}

/** The package variables' types, by name: as declared (var v [N]T), else as their composite literal's (var v = [N]T{…}). One pass over the files. */
function varTypes(parsed: readonly GoFile[], values: readonly ValueDecl[]): Map<string, readonly Tok[]> {
  const out = new Map<string, readonly Tok[]>();
  for (const { toks } of parsed) {
    let depth = 0;
    for (let i = 0; i < toks.length; i++) {
      const t = at(toks, i);
      if (t?.k === "op" && t.text === "{") depth++;
      else if (t?.k === "op" && t.text === "}") depth--;
      if (depth !== 0 || t?.k !== "ident" || t.text !== "var") continue;
      let specs: [number, number][];
      if (at(toks, i + 1)?.text === "(") {
        const end = closing(toks, i + 1);
        specs = splitTop(toks, i + 2, end, ";");
        i = end;
      } else {
        const end = statementEnd(toks, i + 1, toks.length);
        specs = [[i + 1, end]];
        i = end;
      }
      for (const [a, b] of specs) {
        const names: string[] = [];
        let j = a;
        for (let x = at(toks, j); x?.k === "ident"; x = at(toks, j)) {
          names.push(x.text);
          j++;
          if (at(toks, j)?.text !== ",") break;
          j++;
        }
        let e = j;
        while (e < b && at(toks, e)?.text !== "=") {
          const x = at(toks, e);
          e = x?.k === "op" && (x.text === "(" || x.text === "[" || x.text === "{") ? closing(toks, e) + 1 : e + 1;
        }
        if (e <= j) continue;
        const type = toks.slice(j, Math.min(e, b));
        for (const n of names) if (!out.has(n)) out.set(n, type);
      }
    }
  }
  for (const v of values) {
    if (v.kind !== "var" || !v.init || out.has(v.name)) continue;
    const { toks } = v;
    const [a, b] = v.init;
    let k = a;
    while (k < b && at(toks, k)?.text !== "{") {
      const x = at(toks, k);
      k = x?.text === "[" || x?.text === "(" ? closing(toks, k) + 1 : k + 1;
    }
    if (k < b && k > a && closing(toks, k) === b - 1) out.set(v.name, toks.slice(a, k));
  }
  return out;
}

/** The element type of an array of fixed length ([N]T, not a slice), names followed; null for any other type. */
function arrayElem(type: readonly Tok[], decls: ReadonlyMap<string, readonly Tok[]>): readonly Tok[] | null {
  const t = resolveType(type, decls);
  if (at(t, 0)?.text !== "[") return null;
  const close = closing(t, 0);
  if (close <= 1 || close >= t.length - 1) return null;
  return resolveType(t.slice(close + 1), decls);
}

/**
 * Package arrays an init writes one element of before anything could skip it:
 * in the body itself or in a for … range over that array, and before any
 * return, goto, break or continue. `wrote` is what that init writes in place
 * (facts' inPlace, which leaves out names init declares itself).
 */
function filledInInit(f: FuncDecl, wrote: ReadonlyMap<string, number>, out: Set<string>): void {
  if (!f.body) return;
  const { toks } = f;
  const [open, close] = f.body;
  const opened: number[] = [];
  for (let j = open + 1; j < close; j++) {
    const t = at(toks, j);
    if (t?.k === "ident" && ["return", "goto", "break", "continue"].includes(t.text)) return;
    if (t?.k === "op" && t.text === "{") opened.push(j);
    else if (t?.k === "op" && t.text === "}") opened.pop();
    if (t?.k !== "op" || !ASSIGN.has(t.text)) continue;
    const s = statementStart(toks, open, j);
    for (const [a, b] of splitTop(toks, s, j, ",")) {
      const v = at(toks, a)?.text ?? "";
      if (!wrote.has(v) || !isElementWrite(toks, a, b)) continue;
      // every block around it is a for … range v: it runs once per element
      const ranges = opened.filter((q) => q < s).every((q) => at(toks, q - 1)?.text === v && at(toks, q - 2)?.text === "range" && at(toks, statementStart(toks, open, q))?.text === "for");
      if (ranges) out.add(v);
    }
  }
}

/**
 * What a visitor's write v[i] = … costs, by the measurements above: null when
 * it stores nothing (v is an array of numbers or bools that init fills, and
 * every write in the package that the lint can see is such a write), else
 * what to add to the visitor-pays message ("" when v is no fixed-size array).
 */
function inPlaceCosts(parsed: readonly GoFile[], values: readonly ValueDecl[], pkgVars: ReadonlySet<string>, funcNames: ReadonlySet<string>): (v: string) => string | null {
  const decls = typeDecls(parsed);
  const elems = new Map<string, readonly Tok[]>();
  for (const [v, t] of varTypes(parsed, values)) {
    const e = pkgVars.has(v) ? arrayElem(t, decls) : null;
    if (e) elems.set(v, e);
  }
  const scalar = (v: string): boolean => {
    const e = elems.get(v);
    return e?.length === 1 && FIXED_SCALARS.has(at(e, 0)?.text ?? "");
  };
  // init's writes, and anything that could make objects in the realm (every function, init and methods included)
  const filled = new Set<string>();
  let churn: string | null = null;
  for (const g of parsed) {
    for (const f of g.funcs) {
      if (!f.body) continue;
      const fx = facts(f, pkgVars, funcNames);
      if (!f.method && f.name === "init") filledInInit(f, fx.inPlace, filled);
      if (churn !== null) continue;
      const who = f.method ? `the method ${f.name}` : f.name;
      const other = at([...fx.others.keys()], 0);
      const odd = [...fx.inPlace.keys()].find((v) => !scalar(v));
      const esc = at([...fx.escapes.keys()], 0);
      if (other !== undefined) churn = `${who} changes ${other}`;
      else if (odd !== undefined) churn = `${who} changes ${odd}[…], which is not an array of numbers or bools`;
      else if (esc !== undefined) churn = `${who} reaches ${esc} through a method or a pointer`;
    }
  }
  if (churn === null && values.some((v) => v.kind === "var" && v.init !== null && v.toks.slice(v.init[0], v.init[1]).some((t) => t.text === "func"))) {
    churn = "a package variable holds a function";
  }
  const array = " It writes one element of a fixed-size array";
  return (v) => {
    const e = elems.get(v);
    if (e === undefined) return "";
    if (!scalar(v)) return `${array}, but its element type is ${textOf(e, 0, e.length)}: only numbers and bools keep their size whatever is written (gno 1.8.1).`;
    if (!filled.has(v)) return `${array} in place, but init does not write ${v} first (in its body or a for … range ${v}, before any return), so the first such write after the deploy stores 10 bytes (gno 1.8.1). Fill ${v} in init.`;
    if (churn !== null) return `${array} in place, but ${churn}, which can make objects in this realm, and a write in place then stores a byte or two more (gno 1.8.1).`;
    return null;
  };
}

const str = (n: Node | undefined): string | null => (n?.t === "str" ? n.v : null);
const exprText = (n: Node | undefined): string => (n?.t === "expr" ? n.text : "");

/** Lint a room package. `files` are the package's files as deployed (gnomod.toml and .gno; tests are skipped). */
export function lintRoom(files: readonly MemFile[], opts: LintOptions): LintReport {
  const findings: Finding[] = [];
  const add = (severity: Severity, rule: string, file: string, line: number, cite: string, message: string): void => {
    findings.push({ severity, rule, file, line, cite, message });
  };
  const deployed = opts.deployed ?? false;
  const signer = opts.signer ?? null;
  const path = opts.path;
  const expected = packageName(path);

  // --- the package and its path -------------------------------------------
  if (!deployed) {
    const why = pathProblem(path);
    if (why !== "") add("error", "path", "", 0, CITE.chain, `The chain refuses this path: ${why}.`);
    const ns = splitRoomPath(path)?.namespace ?? "";
    if (why === "" && signer !== null && isAddressNamespace(ns) && ns !== signer) {
      add("error", "namespace", "", 0, CITE.names, `Only ${ns} may deploy under its own address. You sign as ${signer}: use gno.land/r/${signer}/… or a name registered to you.`);
    }
  }
  const mod = files.find((f) => f.name === "gnomod.toml");
  // [ \t]*, not \s*: with the m flag, \s also matches newlines, and a body of
  // many blank lines made this quadratic (40K newlines took 0.68 s).
  if (mod && /^[ \t]*private[ \t]*=[ \t]*true\b/mu.test(mod.body)) {
    add("error", "private", "gnomod.toml", 0, CITE.steward1, "gnomod.toml makes this a private package, which its owner may redeploy over: stewards list only code that stays as read.");
  }
  const sources = files.filter((f) => f.name.endsWith(".gno") && !f.name.endsWith("_test.gno") && !f.name.endsWith("_filetest.gno"));
  if (sources.length === 0) {
    add("error", "no-source", "", 0, CITE.chain, "There is no .gno file to deploy.");
    return finish(findings, null, null);
  }
  const parsed: GoFile[] = sources.map((f) => readFile(f.name, f.body));
  for (const g of parsed) {
    if (g.pkg === "") add("error", "package", g.name, 1, CITE.go, "The file has no package clause.");
    else if (g.pkg !== expected && expected !== "") {
      add("error", "package-name", g.name, g.pkgLine, CITE.chain, `The package is "${g.pkg}", but at ${path} the chain wants "package ${expected}".`);
    }
  }

  // --- imports --------------------------------------------------------------
  const nameOf = (importPath: string): string | null => {
    for (const g of parsed) for (const i of g.imports) if (i.path === importPath) return i.name;
    return null;
  };
  const kit = nameOf(KIT_PATH);
  const world = nameOf(WORLD_PATH);
  const tpl = nameOf(TEMPLATES_PATH);
  for (const g of parsed) {
    for (const imp of g.imports) {
      if (imp.name === "_" || imp.name === ".") continue;
      const used = g.toks.some((t, i) => t.k === "ident" && t.text === imp.name && at(g.toks, i + 1)?.text === "." && at(g.toks, i - 1)?.text !== ".");
      if (!used) add("error", "unused-import", g.name, imp.line, CITE.go, `"${imp.path}" is imported and not used: it would not compile.`);
    }
  }

  // --- declarations -----------------------------------------------------------
  const funcs = new Map<string, FuncDecl>();
  for (const g of parsed) for (const f of g.funcs) if (!f.method && f.name !== "init" && f.name !== "_") funcs.set(f.name, f);
  const pkgVars = new Set<string>();
  const consts = new Map<string, string>();
  const values = parsed.flatMap((g) => g.values);
  for (const v of values) if (v.kind === "var") pkgVars.add(v.name);
  for (let pass = 0; pass < 3; pass++) {
    for (const v of values) {
      if (v.kind !== "const" || !v.init) continue;
      const n = parseNode(v.toks, v.init[0], v.init[1], consts);
      if (n.t === "str") consts.set(v.name, n.v);
    }
  }
  const funcNames = new Set(funcs.keys());
  const factsOf = new Map<string, Facts>();
  for (const [name, f] of funcs) factsOf.set(name, facts(f, pkgVars, funcNames));

  // --- RegisterRoom -----------------------------------------------------------
  interface Call { file: GoFile; at: number; fn: FuncDecl | null }
  const regs: Call[] = [];
  if (world !== null) {
    for (const g of parsed) {
      g.toks.forEach((t, i) => {
        if (t.k === "ident" && t.text === world && at(g.toks, i + 1)?.text === "." && at(g.toks, i + 2)?.text === "RegisterRoom" && at(g.toks, i + 3)?.text === "(") {
          const fn = g.funcs.find((f) => f.body !== null && f.body[0] < i && i < f.body[1]) ?? null;
          regs.push({ file: g, at: i, fn });
        }
      });
    }
  }
  let spec: RoomSpec | null = null;
  let code: boolean | null = null;
  let handlerName: string | null = null;
  let describeName: string | null = null;
  let verbs: string[] | null = null;
  let scene: string | null = null;

  if (regs.length === 0) {
    add("error", "register", "", 0, CITE.world, world === null
      ? `A room imports the world (${WORLD_PATH}) and calls RegisterRoom from init. This package does neither, so it would deploy as a plain realm, not a room.`
      : "This package never calls RegisterRoom, so it would deploy as a plain realm, not a room.");
  }
  if (regs.length > 1) {
    const second = at(regs, 1);
    add("error", "register-twice", second?.file.name ?? "", second ? at(second.file.toks, second.at)?.line ?? 0 : 0, CITE.world, "RegisterRoom is called more than once: the second call panics (room already registered), and the deploy fails.");
  }
  const reg = at(regs, 0);
  if (reg) {
    const { toks } = reg.file;
    const line = at(toks, reg.at)?.line ?? 0;
    if (reg.fn?.name !== "init" || reg.fn.method) {
      add("error", "register-init", reg.file.name, line, CITE.world, "Call RegisterRoom from init. The world registers only the realm being deployed, signed by its deployer; from any other function the call comes too late, or from the wrong caller.");
    }
    const open = reg.at + 3;
    const close = closing(toks, open);
    const args = splitTop(toks, open + 1, close, ",").filter(([a, b]) => b > a && !(b - a === 1 && at(toks, a)?.auto));
    const cur = reg.fn?.params[0]?.name ?? "cur";
    const [a0, a1, a2, a3] = [at(args, 0), at(args, 1), at(args, 2), at(args, 3)];
    if (!a0 || textOf(toks, a0[0], a0[1]) !== `cross(${cur})`) {
      add("error", "register-cross", reg.file.name, line, CITE.world, `RegisterRoom's first argument is cross(${cur}): the world needs to know which realm is registering.`);
    }
    if (args.length !== 4) {
      add("error", "register-args", reg.file.name, line, CITE.world, "RegisterRoom takes four arguments: cross(cur), the kit.Spec, the describe func (or nil) and the handler (or nil).");
    }
    const fnArg = (a: [number, number] | undefined): string | null => (a ? textOf(toks, a[0], a[1]) : null);
    const describeArg = fnArg(a2);
    const handleArg = fnArg(a3);
    describeName = describeArg !== null && describeArg !== "nil" ? describeArg : null;
    handlerName = handleArg !== null && handleArg !== "nil" ? handleArg : null;
    if (describeArg !== null && handleArg !== null) code = describeName !== null || handlerName !== null;

    // the spec
    if (a1) {
      const n = parseNode(toks, a1[0], a1[1], consts);
      if (n.t === "comp" && kit !== null && n.type === `${kit}.Spec`) {
        spec = checkSpec(n, reg.file.name, signer, add);
        scene = spec.scene;
        verbs = spec.verbs ? [...spec.verbs] : null;
      } else {
        add("note", "spec-opaque", reg.file.name, line, CITE.spec, "The kit.Spec is not written out in the call, so its title, scene and verbs were not checked here.");
      }
    }
  }

  // --- the handler and the describe func ---------------------------------------
  const checkFn = (name: string, role: "handler" | "describe"): void => {
    const f = funcs.get(name);
    const regLine = (reg ? at(reg.file.toks, reg.at)?.line ?? 0 : 0);
    if (!f) {
      add("error", `${role}-missing`, reg?.file.name ?? "", regLine, CITE.go, `The ${role} "${name}" is not a function declared in this package.`);
      return;
    }
    if (/^\p{Lu}/u.test(name)) {
      add("warning", `${role}-exported`, f.file, f.line, CITE.core11, `${name} is exported, so any realm can call it, or register it as its own room's ${role}. kit.Check refuses them, but a room's ${role} should be unexported (handle, describe).`);
    }
    const ctxType = kit !== null ? `${kit}.Ctx` : "kit.Ctx";
    const want = role === "handler" ? (kit !== null ? `${kit}.Reply` : "kit.Reply") : "string";
    const p = f.params;
    if (p.length !== 2 || p[0]?.type !== "realm" || p[1]?.type !== ctxType || f.results !== want) {
      add("error", `${role}-signature`, f.file, f.line, CITE.world, `The ${role} must be func ${name}(cur realm, ctx ${ctxType}) ${want}: RegisterRoom takes no other shape.`);
      return;
    }
    if (!f.body) return;
    const { toks } = f;
    const [open, close] = f.body;
    const curName = p[0]?.name ?? "cur";
    const ctxName = p[1]?.name ?? "ctx";
    let firstEnd = open + 1;
    while (firstEnd < close && at(toks, firstEnd)?.text !== ";") {
      const x = at(toks, firstEnd);
      firstEnd = x?.k === "op" && (x.text === "(" || x.text === "[" || x.text === "{") ? closing(toks, firstEnd) + 1 : firstEnd + 1;
    }
    const first = textOf(toks, open + 1, firstEnd);
    const check = `${kit ?? "kit"}.Check(${ctxName},${curName})`;
    if (first !== check) {
      const anywhere = toks.slice(open, close).some((t, i) => t.text === "Check" && at(toks, open + i - 1)?.text === "." && at(toks, open + i - 2)?.text === (kit ?? "kit"));
      if (anywhere) add("warning", "check-first", f.file, f.line, CITE.check, `Call ${kit ?? "kit"}.Check(${ctxName}, ${curName}) first in ${name}, before anything else reads the ctx.`);
      else add("error", "check-missing", f.file, f.line, CITE.check, `${name} never calls ${kit ?? "kit"}.Check(${ctxName}, ${curName}): without it any realm could call it with a ctx it made up.`);
    }
    if (role === "handler") {
      let k = close - 1;
      while (k > open && at(toks, k)?.auto) k--;
      let s = k;
      while (s > open && at(toks, s - 1)?.text !== ";" && at(toks, s - 1)?.text !== "{" && at(toks, s - 1)?.text !== "}") s--;
      const last = textOf(toks, s, k + 1);
      if (last !== `return ${kit ?? "kit"}.Unknown(${ctxName})`) {
        add("warning", "unknown-last", f.file, at(toks, k)?.line ?? f.line, CITE.core11, `End ${name} with return ${kit ?? "kit"}.Unknown(${ctxName}): the world then answers a verb the room does not know in its own voice, with "did you mean".`);
      }
    } else {
      add("note", "describe-cost", f.file, f.line, CITE.cheap, "A describe func runs on every look and every arrival. Leave it nil unless the text depends on the player.");
    }
  };
  if (describeName !== null) checkFn(describeName, "describe");
  if (handlerName !== null) checkFn(handlerName, "handler");
  if (code === false) add("note", "scenery", "", 0, CITE.world, "No handler and no describe func: scenery. The world lists it as soon as it registers.");
  if (code === true) add("note", "unlisted", "", 0, CITE.world, "A room with code registers unlisted. Nobody can walk or dig into it until a steward has read its code and listed it.");

  // --- state: who writes the realm's own variables ---------------------------
  const roots = [handlerName, describeName].filter((x): x is string => x !== null && funcs.has(x));
  const visitorFns = reach(roots, factsOf);
  const visitorWrites = new Map<string, { fn: string; line: number; inPlace: boolean }>();
  const visitorReads = new Set<string>();
  for (const fn of visitorFns) {
    const fx = factsOf.get(fn);
    if (!fx) continue;
    for (const [v, l] of fx.others) if (visitorWrites.get(v)?.inPlace !== false) visitorWrites.set(v, { fn, line: l, inPlace: false });
    for (const [v, l] of fx.inPlace) if (!visitorWrites.has(v)) visitorWrites.set(v, { fn, line: l, inPlace: true });
    for (const v of fx.reads) visitorReads.add(v);
  }
  const inPlace = [...visitorWrites.values()].some((w) => w.inPlace) ? inPlaceCosts(parsed, values, pkgVars, funcNames) : null;
  for (const [v, at] of visitorWrites) {
    const why = at.inPlace && inPlace ? inPlace(v) : "";
    if (why === null) continue; // a write in place that stores nothing
    add("error", "visitor-pays", funcs.get(at.fn)?.file ?? "", at.line, CITE.steward2,
      `${at.fn} changes the package variable ${v} while a player's command runs: that player pays the storage deposit for it. Keep per-player state in flags (Set) and shared state in the scene (Show).${why}`);
  }
  for (const [name, f] of funcs) {
    if (!/^\p{Lu}/u.test(name) || name === handlerName || name === describeName) continue;
    const r = reach([name], factsOf);
    const changes = new Set<string>();
    for (const fn of r) for (const v of factsOf.get(fn)?.writes.keys() ?? []) changes.add(v);
    const steer = [...changes].filter((v) => visitorReads.has(v));
    if (steer.length > 0) {
      add("error", "owner-can-change", f.file, f.line, CITE.steward4, `${name} is exported and changes ${steer.join(", ")}, which the room's ${handlerName !== null ? "handler" : "describe func"} reads: whoever calls it can change what the room does after it was reviewed.`);
    }
    if (roots.some((x) => r.has(x))) {
      add("warning", "exported-wrapper", f.file, f.line, CITE.deputy, `${name} is exported and calls the room's ${handlerName !== null && r.has(handlerName) ? "handler" : "describe func"}. kit.Check refuses any caller but the world, so it cannot work; remove it.`);
    }
    if (world !== null) {
      for (const fn of r) {
        const l = factsOf.get(fn)?.selCalls.get(`${world}.UpdateRoom`);
        if (l !== undefined) {
          add("warning", "update-room", f.file, l, CITE.steward4, `${name} is exported and reaches ${world}.UpdateRoom, so the room's title, blurb, scene and verbs can change after review. Stewards read what it could show.`);
          break;
        }
      }
    }
  }

  // --- templates --------------------------------------------------------------
  const gateTypes = new Set<string>();
  let walks = false;
  const tplLiterals: { type: string; node: Node & { t: "comp" }; file: string }[] = [];
  for (const g of parsed) {
    const { toks } = g;
    for (let i = 0; i < toks.length; i++) {
      const t = at(toks, i);
      if (tpl === null || t?.k !== "ident" || t.text !== tpl || at(toks, i + 1)?.text !== "." || at(toks, i - 1)?.text === ".") continue;
      const typ = at(toks, i + 2)?.text ?? "";
      if (typ === "Walk" && at(toks, i + 3)?.text === "(") walks = true;
      // a composite literal, not a function's result type before its body: func door() templates.Door {
      if (TEMPLATE_TYPES.has(typ) && at(toks, i + 3)?.text === "{" && at(toks, i - 1)?.text !== ")") {
        const node = parseNode(toks, i, exprEnd(toks, i), consts);
        if (node.t === "comp") tplLiterals.push({ type: typ, node, file: g.name });
      }
    }
  }
  for (const v of values) {
    if (v.kind !== "var" || !v.init || tpl === null) continue;
    const it = v.toks.slice(v.init[0], v.init[1]);
    const typ = it.find((t, i) => t.text === tpl && it[i + 1]?.text === "." && TEMPLATE_TYPES.has(it[i + 2]?.text ?? ""));
    if (typ) {
      add("warning", "template-var", v.file, v.line, CITE.templates, `${v.name} keeps a template in a package variable: its value is stored at your deposit and read back on every command that touches it. Build it in a function (func ${v.name}() …) instead.`);
    }
  }
  for (const { type, node, file } of tplLiterals) {
    const f = node.fields;
    const at = node.line;
    const label = `templates.${type}`;
    if (type === "Door" || type === "ItemGate") {
      const exit = str(f.get("Exit"));
      if (exit === null || !exitWord(exit)) {
        add("error", "gate-exit", file, at, CITE.templates, `${label}'s Exit ${exit === null ? "is not set" : `"${exit}" is not an exit name`}: spell it as the world does (north, up, never n or u). A gate on a name no move can match panics.`);
      }
      gateTypes.add(type);
    }
    if (type === "Door") {
      const key = str(f.get("Key"));
      if (key !== null && key !== "" && !isWord(key, 16)) add("error", "door-key", file, at, CITE.templates, `${label}'s Key "${key}" is not an item kind (a word of at most 16 bytes).`);
      if (exprText(f.get("Shared")) === "true") {
        const prop = str(f.get("Prop"));
        if (prop === null || (scene !== null && !validState(scene || DEFAULT_SCENE, prop, "open"))) {
          add("error", "door-shared", file, at, CITE.templates, `A Shared door shows itself open in the scene, so its Prop must be a prop in the scene whose sprite has an "open" state.`);
        }
      }
    }
    if (type === "ItemGate" && str(f.get("Issuer")) === null && !f.has("Issuer")) {
      add("warning", "gate-issuer", file, at, CITE.templates, `${label} has no Issuer, so an item of that kind minted by any room passes, and anyone can deploy a room that mints one.`);
    }
    if (type === "Container") {
      const prop = str(f.get("Prop"));
      if (prop !== null && prop !== "" && scene !== null && !validState(scene || DEFAULT_SCENE, prop, "open")) {
        add("error", "container-prop", file, at, CITE.templates, `The container shows "${prop}" open in the scene when someone opens it, but the scene has no prop "${prop}" whose sprite has an "open" state. Leave Prop empty for sprites without one (barrel, crate).`);
      }
      const contents = f.get("Contents");
      if (contents?.t === "comp" && contents.elems.length > 3) add("error", "container-contents", file, at, CITE.templates, "A container holds at most 3 Contents (kit.MaxGrants).");
    }
    if (type === "Riddle") {
      const answers = f.get("Answers");
      if (answers === undefined || (answers.t === "comp" && answers.elems.length === 0)) add("error", "riddle-answers", file, at, CITE.templates, "A Riddle needs at least one entry in Answers.");
    }
    if (type === "Lock") {
      const digits = exprText(f.get("Digits"));
      if (digits !== "" && /^\d+$/u.test(digits)) {
        const n = Number(digits);
        if (n !== 0 && (n < 3 || n > 8)) add("error", "lock-digits", file, at, CITE.templates, `A Lock's Digits are 3 to 8 (0 means 4), not ${digits}.`);
      }
      const move = str(f.get("Move"));
      if (move !== null && move !== "") {
        gateTypes.add("Lock");
        if (!exitWord(move)) add("error", "gate-exit", file, at, CITE.templates, `The Lock's Move "${move}" is not an exit name: spell it as the world does (north, up, never n or u).`);
      }
    }
    if (type === "Dialogue") checkDialogue(node, file, add);
  }
  if (gateTypes.size > 0 && verbs !== null && !verbs.includes("go")) {
    const reg0 = (reg ? at(reg.file.toks, reg.at)?.line ?? 0 : 0);
    add("error", "gate-go", reg?.file.name ?? "", reg0, CITE.templates, `The room uses a gate (${[...gateTypes].join(", ")}) but its Verbs do not declare "go", so the world moves players itself and the gate never sees them. Add go to Verbs.`);
  }
  if (verbs?.includes("go") && !walks && handlerName !== null) {
    const usesGo = parsed.some((g) => g.toks.some((t, i) => t.text === "Go" && at(g.toks, i - 1)?.text === "." && at(g.toks, i + 1)?.text === "("));
    if (!usesGo) add("warning", "go-without-walk", reg?.file.name ?? "", 0, CITE.templates, `Verbs declare "go", so every move out of this room reaches the handler, and nothing in it moves players: end with templates.Walk(ctx) before kit.Unknown, or ungated exits stop working.`);
  }
  if (handlerName !== null && tpl !== null) gateBeforeWalk(funcs.get(handlerName), tpl, funcs, add);

  // --- reply builders with literal arguments -----------------------------------------
  const dialogue = tplLiterals.some((l) => l.type === "Dialogue");
  for (const g of parsed) checkReplies(g, kit, scene, dialogue, consts, add);

  return finish(findings, spec, code);
}

/** The world's defaultScene (world.gno), drawn for a room whose Scene is "". */
export const DEFAULT_SCENE = "bg=stone;floor=wood;light=torch@2,0;light=t2:torch@9,0";

function finish(findings: Finding[], spec: RoomSpec | null, code: boolean | null): LintReport {
  const order: Record<Severity, number> = { error: 0, warning: 1, note: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || a.file.localeCompare(b.file) || a.line - b.line);
  return {
    findings, spec, code,
    errors: findings.filter((f) => f.severity === "error").length,
    warnings: findings.filter((f) => f.severity === "warning").length,
  };
}

type Add = (severity: Severity, rule: string, file: string, line: number, cite: string, message: string) => void;

function checkSpec(n: Node & { t: "comp" }, file: string, signer: string | null, add: Add): RoomSpec {
  const f = n.fields;
  const lineOf = (k: string): number => f.get(k)?.line ?? n.line;
  const owner = f.get("Owner");
  if (!owner) add("error", "owner", file, n.line, CITE.world, "The spec has no Owner: the world refuses a room without a valid owner address.");
  else {
    const literal = (owner.t === "str" ? owner.v : owner.t === "expr" ? owner.text : "").match(/g1[02-9ac-hj-np-z]{38}/u)?.[0] ?? null;
    if (literal !== null && signer !== null && literal !== signer && !/Previous\(\)/u.test(owner.t === "expr" ? owner.text : "")) {
      add("error", "owner", file, lineOf("Owner"), CITE.world, `The Owner is ${literal}, but ${signer} signs the deploy: the world takes only the signing account as a room's owner. Use cur.Previous().Address().`);
    }
  }
  const title = str(f.get("Title"));
  if (f.has("Title") && title === null) {
    // not a literal: not checked
  } else if (title === null || !visible(title.slice(0, 48))) {
    add("error", "title", file, lineOf("Title"), CITE.spec, "A room needs a Title with a letter or digit in it.");
  } else if (bytes(title) > 48) {
    add("warning", "title-long", file, lineOf("Title"), CITE.spec, `The Title is ${String(bytes(title))} bytes; the world cuts it to 48.`);
  }
  const blurb = str(f.get("Blurb"));
  if (blurb !== null && bytes(blurb) > 600) add("error", "blurb-long", file, lineOf("Blurb"), CITE.spec, `The Blurb is ${String(bytes(blurb))} bytes; the world refuses more than 600.`);
  const scene = str(f.get("Scene"));
  const sceneMissing = !f.has("Scene") || scene === "";
  if (scene !== null && scene !== "") {
    const why = sceneProblem(scene);
    if (why !== "") add("error", "scene", file, lineOf("Scene"), CITE.spec, `The world refuses the Scene: ${why}.`);
  } else if (sceneMissing) {
    add("note", "scene-default", file, n.line, CITE.spec, "No Scene: the room is drawn as the world's default room.");
  }
  let verbs: string[] | null = null;
  const verbText = str(f.get("Verbs"));
  if (!f.has("Verbs")) verbs = [];
  else if (verbText !== null) {
    verbs = [];
    if (verbText !== "") {
      for (const raw of verbText.split(",")) {
        const v = raw.trim();
        if (!isWord(v, 16)) add("error", "verb", file, lineOf("Verbs"), CITE.spec, `The world refuses the verb "${v}": a verb is a word of a-z, 0-9, _ and -, at most 16 bytes.`);
        else if (!verbs.includes(v)) verbs.push(v);
        if (v === "move" || v === "walk" || v === "travel") {
          add("warning", "verb-go", file, lineOf("Verbs"), CITE.templates, `The grammar reads "${v}" as go, always, so the room never sees it: use push, shift or lift.`);
        }
      }
      if (verbs.length > 16) add("error", "verbs-many", file, lineOf("Verbs"), CITE.spec, "The world refuses more than 16 verbs.");
    }
  }
  if ([title, blurb].some((s) => s !== null && /[^\x20-\x7e]/u.test(s))) {
    add("note", "ascii", file, lineOf("Blurb"), CITE.cheap, "The title or blurb has text outside printable ASCII: the world checks such text rune by rune, which costs gas on every look.");
  }
  return { title, blurb, scene: scene ?? (sceneMissing ? "" : null), verbs };
}

function checkDialogue(node: Node & { t: "comp" }, file: string, add: Add): void {
  const nodes = node.fields.get("Nodes");
  if (nodes?.t !== "comp") return;
  const ids: string[] = [];
  for (const n of nodes.elems) {
    if (n.t !== "comp") continue;
    const id = str(n.fields.get("ID"));
    if (id !== null) {
      if (!isWord(id, 16)) add("error", "dialogue-id", file, n.line, CITE.templates, `Dialogue node ID "${id}" must be a word of at most 16 bytes.`);
      if (ids.includes(id)) add("error", "dialogue-dup", file, n.line, CITE.templates, `Two Dialogue nodes are called "${id}".`);
      ids.push(id);
    }
  }
  for (const n of nodes.elems) {
    if (n.t !== "comp") continue;
    const opts = n.fields.get("Options");
    if (opts?.t !== "comp") continue;
    if (opts.elems.length > 5) add("error", "dialogue-options", file, opts.line, CITE.templates, "A Dialogue node has at most 5 options.");
    const keys: string[] = [];
    for (const o of opts.elems) {
      if (o.t !== "comp") continue;
      const key = str(o.fields.get("Key"));
      if (key !== null) {
        if (!isWord(key, 16)) add("error", "dialogue-key", file, o.line, CITE.templates, `Option key "${key}" must be a word (what a player types after choose).`);
        if (keys.includes(key)) add("error", "dialogue-key-dup", file, o.line, CITE.templates, `Two options of one node have the key "${key}".`);
        keys.push(key);
      }
      const next = str(o.fields.get("Next"));
      if (next !== null && next !== "" && !ids.includes(next)) add("error", "dialogue-next", file, o.line, CITE.templates, `Option "${key ?? "?"}" leads to node "${next}", which does not exist.`);
      const flag = str(o.fields.get("Flag"));
      if (flag !== null && flag !== "") {
        const [k = "", v = "1"] = flag.includes("=") ? [flag.slice(0, flag.indexOf("=")), flag.slice(flag.indexOf("=") + 1)] : [flag];
        if (!isWord(k, 16) || !isClean(v, 64)) add("error", "dialogue-flag", file, o.line, CITE.templates, `Option flag "${flag}" is not key or key=value (a word, and up to 64 bytes of clean text).`);
        else if (k === "talk" || k.startsWith("talk-")) add("error", "dialogue-flag", file, o.line, CITE.templates, `Flag keys beginning talk- belong to Dialogues: "${k}" would be cleared whenever the player talks.`);
      }
    }
  }
}

/** A gate whose Handle comes after templates.Walk in the handler never sees the moves Walk takes. */
function gateBeforeWalk(f: FuncDecl | undefined, tpl: string, funcs: ReadonlyMap<string, FuncDecl>, add: Add): void {
  if (!f?.body) return;
  const { toks } = f;
  const [open, close] = f.body;
  const gateFns = new Set([...funcs.values()].filter((g) => [...GATES].some((t) => g.results === `${tpl}.${t}`)).map((g) => g.name));
  const gateVars = new Set<string>();
  let walkAt = -1;
  for (let j = open + 1; j < close; j++) {
    const t = at(toks, j);
    if (t?.text === ":=") {
      // lectern, ladder := lectern(), ladder()
      const lhs = splitTop(toks, statementStart(toks, open, j), j, ",");
      const rhs = splitTop(toks, j + 1, statementEnd(toks, j + 1, close), ",");
      lhs.forEach(([a, b], k) => {
        const r = at(rhs, k);
        let a2 = a;
        while (a2 < b && isKeyword(at(toks, a2)?.text ?? "")) a2++;
        // the whole value is a call of a function that returns a gate
        if (r && b - a2 === 1 && gateFns.has(at(toks, r[0])?.text ?? "") && at(toks, r[0] + 1)?.text === "(" && closing(toks, r[0] + 1) === r[1] - 1) {
          gateVars.add(at(toks, a2)?.text ?? "");
        }
      });
    }
    if (walkAt < 0 && t?.text === tpl && at(toks, j + 1)?.text === "." && at(toks, j + 2)?.text === "Walk") walkAt = j;
    if (walkAt >= 0 && t?.text === "Handle" && at(toks, j - 1)?.text === "." && at(toks, j + 1)?.text === "(") {
      // the receiver: x.Handle or x(…).Handle
      let r = j - 2;
      if (at(toks, r)?.text === ")") {
        let depth = 0;
        for (; r > open; r--) {
          if (at(toks, r)?.text === ")") depth++;
          else if (at(toks, r)?.text === "(" && --depth === 0) break;
        }
        r--;
      }
      const recv = at(toks, r)?.text ?? "";
      if (gateFns.has(recv) || gateVars.has(recv)) {
        add("warning", "gate-after-walk", f.file, at(toks, j)?.line ?? f.line, CITE.templates, "A gate is handled after templates.Walk, which moves the player first: put gates before Walk.");
        return;
      }
    }
  }
}

function statementEnd(toks: readonly Tok[], from: number, close: number): number {
  for (let j = from; j < close; j++) {
    const t = at(toks, j);
    if (t?.k === "op" && (t.text === "(" || t.text === "[" || t.text === "{")) {
      j = closing(toks, j);
      continue;
    }
    if (t?.text === ";") return j;
  }
  return close;
}

/** Variables in a file that hold a kit.Reply: params and vars of that type, and names given a reply. */
function replyVars(g: GoFile, kit: string | null): Set<string> {
  const out = new Set<string>();
  if (kit === null) return out;
  const reply = `${kit}.Reply`;
  for (const f of g.funcs) for (const p of f.params) if (p.type === reply) out.add(p.name);
  const { toks } = g;
  for (let j = 0; j < toks.length; j++) {
    const t = at(toks, j);
    if (t?.k === "ident" && t.text === "var" && at(toks, j + 1)?.k === "ident" && textOf(toks, j + 2, j + 5) === reply) out.add(at(toks, j + 1)?.text ?? "");
    if (t?.k !== "op" || (t.text !== ":=" && t.text !== "=")) continue;
    const end = statementEnd(toks, j + 1, toks.length);
    const rhs = toks.slice(j + 1, end);
    const makesReply = rhs.some((x, k) => (x.text === kit && at(rhs, k + 1)?.text === "." && (at(rhs, k + 2)?.text === "Say" || at(rhs, k + 2)?.text === "Unknown"))
      || (x.text === "Handle" && at(rhs, k - 1)?.text === "." && at(rhs, k + 1)?.text === "("));
    if (!makesReply) continue;
    let s = j - 1;
    while (s > 0 && at(toks, s - 1)?.text !== ";" && at(toks, s - 1)?.text !== "{" && at(toks, s - 1)?.text !== "}") s--;
    const first = toks.slice(s, j).find((x) => x.k === "ident" && !isKeyword(x.text));
    if (first) out.add(first.text);
  }
  return out;
}

/** Literal arguments of the kit.Reply builders: what kit.Validate and the world would refuse, or cut. */
function checkReplies(g: GoFile, kit: string | null, scene: string | null, dialogue: boolean, consts: ReadonlyMap<string, string>, add: Add): void {
  const { toks } = g;
  const argsOf = (open: number): Node[] => splitTop(toks, open + 1, closing(toks, open), ",").map(([a, b]) => parseNode(toks, a, b, consts));
  const replies = replyVars(g, kit);
  for (let i = 1; i + 1 < toks.length; i++) {
    const t = at(toks, i);
    if (t?.k !== "ident" || at(toks, i + 1)?.text !== "(") continue;
    const viaDot = at(toks, i - 1)?.text === ".";
    const recv = at(toks, i - 2)?.text ?? "";
    if (!viaDot) continue;
    const isKit = recv === kit;
    // a builder on a reply: chained (kit.Say(…).Give) or a variable holding one, never another type's Set or Show
    if (!isKit && recv !== ")" && !replies.has(recv)) continue;
    const line = t.line;
    switch (t.text) {
      case "Give": {
        if (isKit) break;
        const [kind, name, note] = argsOf(i + 1);
        const k = str(kind);
        const n = str(name);
        const o = str(note);
        if (k !== null && (!isWord(k, 16) || k === "a" || k === "an" || k === "the")) add("error", "give-kind", g.name, line, CITE.validate, `Give's kind "${k}" is not an item kind (a word of at most 16 bytes, not an article): the world refuses the whole command.`);
        if (n !== null && (n === "" || !isClean(n, 32))) add("error", "give-name", g.name, line, CITE.validate, `Give's name "${n}" must be 1 to 32 bytes of clean text: the world refuses the whole command.`);
        if (o !== null && !isClean(o, 140)) add("error", "give-note", g.name, line, CITE.validate, "Give's note must be at most 140 bytes of clean text: the world refuses the whole command.");
        break;
      }
      case "Set": {
        if (isKit) break;
        const [key, value] = argsOf(i + 1);
        const k = str(key);
        const v = str(value);
        if (k !== null && !isWord(k, 16)) add("error", "flag-key", g.name, line, CITE.validate, `Flag key "${k}" must be a word of at most 16 bytes: the world refuses the whole command.`);
        if (v !== null && !isClean(v, 64)) add("error", "flag-value", g.name, line, CITE.validate, "A flag's value must be at most 64 bytes of clean text.");
        if (k !== null && dialogue && (k === "talk" || k.startsWith("talk-"))) add("warning", "flag-talk", g.name, line, CITE.templates, `Flag keys beginning talk- belong to the room's Dialogue, which clears them when the player talks.`);
        break;
      }
      case "Clear": {
        if (isKit) break;
        const k = str(argsOf(i + 1)[0]);
        if (k !== null && !isWord(k, 16)) add("error", "flag-key", g.name, line, CITE.validate, `Flag key "${k}" must be a word of at most 16 bytes.`);
        break;
      }
      case "Show": {
        if (isKit) break;
        const [prop, state] = argsOf(i + 1);
        const p = str(prop);
        const s = str(state);
        if (p !== null && s !== null && scene !== null && !validState(scene || DEFAULT_SCENE, p, s)) {
          add("error", "show", g.name, line, CITE.world, `Show("${p}", "${s}"): the scene has no prop "${p}" with a state "${s}", and the world refuses a scene change it cannot draw.`);
        }
        break;
      }
      case "Go": {
        if (isKit) break;
        const e = str(argsOf(i + 1)[0]);
        if (e !== null && !exitWord(e)) add("error", "go-exit", g.name, line, CITE.validate, `Go("${e}"): exits are named as the world spells them (north, up), so this move can never match one.`);
        break;
      }
      case "Say":
      case "Then":
      case "Echo": {
        if (t.text === "Say" && !isKit) break;
        const max = t.text === "Echo" ? 140 : 280;
        for (const a of argsOf(i + 1)) {
          const s = str(a);
          if (s !== null && bytes(s) > max) {
            add("warning", "line-long", g.name, a.line, CITE.validate, `A ${t.text === "Echo" ? "line the room echoes" : "reply line"} is ${String(bytes(s))} bytes; the world cuts it at ${String(max)}, mid-word.`);
          }
        }
        break;
      }
      default:
        break;
    }
  }
}
