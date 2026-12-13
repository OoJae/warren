// Just enough of Go's syntax to read a room's source (docs/design-web.md
// §1.3): a tokenizer with the spec's automatic semicolons, the top-level
// declarations of a file, and composite literals such as kit.Spec{…} and
// templates.Door{…}. It reads; it never runs or rewrites anything. Builder
// text in it stays text: the Workshop renders it with React, never as HTML.

/** a[i], or undefined past either end: the app's tsconfig types a[i] as always there, and reading past the end is normal here. */
export function at<T>(a: readonly T[], i: number): T | undefined {
  return i >= 0 && i < a.length ? a[i] : undefined;
}

export type TokKind = "ident" | "str" | "char" | "num" | "op";

export interface Tok {
  readonly k: TokKind;
  /** as written (a string literal with its quotes) */
  readonly text: string;
  /** str: the decoded value; otherwise the text */
  readonly value: string;
  readonly line: number;
  /** offset of its first character in the source */
  readonly pos: number;
  /** a semicolon the lexer inserted at a line end (Go spec, "Semicolons") */
  readonly auto?: boolean;
}

const KEYWORDS = new Set([
  "break", "case", "chan", "const", "continue", "default", "defer", "else", "fallthrough", "for", "func", "go", "goto", "if",
  "import", "interface", "map", "package", "range", "return", "select", "struct", "switch", "type", "var",
]);
const ENDS_STATEMENT_KW = new Set(["break", "continue", "fallthrough", "return"]);
const OPS = [
  "<<=", ">>=", "&^=", "...", "&&", "||", "<-", "++", "--", "==", "!=", "<=", ">=", ":=", "+=", "-=", "*=", "/=", "%=", "&=", "|=",
  "^=", "<<", ">>", "&^", "+", "-", "*", "/", "%", "&", "|", "^", "<", ">", "=", "!", "(", ")", "[", "]", "{", "}", ",", ";", ".",
  ":", "~",
];
const IDENT = /[\p{L}_][\p{L}\p{Nd}_]*/uy;
const NUMBER = /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)i?/y;

export function isKeyword(s: string): boolean {
  return KEYWORDS.has(s);
}

/** Decode the body of a "…" or '…' literal (Go escapes). */
function unescape(body: string): string {
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== "\\") {
      out += c;
      continue;
    }
    const e = body[++i] ?? "";
    const simple: Readonly<Record<string, string | undefined>> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"' };
    const s = simple[e];
    if (s !== undefined) {
      out += s;
    } else if (e === "x" || e === "u" || e === "U") {
      const n = e === "x" ? 2 : e === "u" ? 4 : 8;
      const code = parseInt(body.slice(i + 1, i + 1 + n), 16);
      out += Number.isNaN(code) || code > 0x10ffff ? "�" : String.fromCodePoint(code);
      i += n;
    } else if (/[0-7]/u.test(e)) {
      out += String.fromCharCode(parseInt(body.slice(i, i + 3), 8) & 0xff);
      i += 2;
    } else {
      out += e;
    }
  }
  return out;
}

/** Tokens of a Go source file, with the semicolons the spec inserts at line ends. */
export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  const semi = (): void => {
    const last = at(out, out.length - 1);
    if (!last) return;
    const ends = last.k === "ident" ? !KEYWORDS.has(last.text) || ENDS_STATEMENT_KW.has(last.text)
      : last.k !== "op" || last.text === ")" || last.text === "]" || last.text === "}" || last.text === "++" || last.text === "--";
    if (ends) out.push({ k: "op", text: ";", value: ";", line, pos: i, auto: true });
  };
  const push = (k: TokKind, text: string, value: string, at: number): void => { out.push({ k, text, value, line: at, pos: i }); };
  while (i < n) {
    const c = src[i] ?? "";
    if (c === "\n") {
      semi();
      line++;
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v" || c === "﻿") {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const e = src.indexOf("\n", i);
      i = e < 0 ? n : e;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      const end = e < 0 ? n : e + 2;
      const lines = src.slice(i, end).split("\n").length - 1;
      if (lines > 0) {
        semi();
        line += lines;
      }
      i = end;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
      const end = Math.min(j, n);
      const text = src.slice(i, end + 1);
      push(c === '"' ? "str" : "char", text, unescape(src.slice(i + 1, end)), line);
      i = end + 1;
      continue;
    }
    if (c === "`") {
      const e = src.indexOf("`", i + 1);
      const end = e < 0 ? n : e;
      const body = src.slice(i + 1, end);
      push("str", src.slice(i, end + 1), body.replace(/\r/gu, ""), line);
      line += body.split("\n").length - 1;
      i = end + 1;
      continue;
    }
    if (/\d/u.test(c) || (c === "." && /\d/u.test(src[i + 1] ?? ""))) {
      NUMBER.lastIndex = i;
      const m = NUMBER.exec(src);
      const text = m?.[0] ?? c;
      push("num", text, text, line);
      i += text.length;
      continue;
    }
    IDENT.lastIndex = i;
    const id = IDENT.exec(src);
    if (id) {
      push("ident", id[0], id[0], line);
      i += id[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i)) ?? c;
    push("op", op, op, line);
    i += op.length;
  }
  semi();
  return out;
}

const OPEN: Readonly<Record<string, string | undefined>> = { "(": ")", "[": "]", "{": "}" };

/** The index of the bracket that closes toks[i] (one of ( [ {), or toks.length if it never closes. */
export function closing(toks: readonly Tok[], i: number): number {
  const open = at(toks, i)?.text ?? "";
  const close = OPEN[open];
  if (close === undefined) return i;
  let depth = 0;
  for (let j = i; j < toks.length; j++) {
    const t = at(toks, j);
    if (t?.k !== "op") continue;
    if (t.text === "(" || t.text === "[" || t.text === "{") depth++;
    else if (t.text === ")" || t.text === "]" || t.text === "}") {
      depth--;
      if (depth === 0) return j;
    }
  }
  return toks.length;
}

/** Split toks[from, to) at depth-0 tokens with text `sep`. */
export function splitTop(toks: readonly Tok[], from: number, to: number, sep: string): [number, number][] {
  const parts: [number, number][] = [];
  let start = from;
  for (let j = from; j < to; j++) {
    const t = at(toks, j);
    if (t?.k === "op" && OPEN[t.text] !== undefined) {
      j = closing(toks, j);
      continue;
    }
    if (t?.k === "op" && t.text === sep) {
      parts.push([start, j]);
      start = j + 1;
    }
  }
  if (start < to) parts.push([start, to]);
  return parts;
}

export const textOf = (toks: readonly Tok[], from: number, to: number): string => {
  let s = "";
  for (let j = from; j < to; j++) {
    const t = at(toks, j);
    if (!t || t.auto) continue;
    const prev = at(toks, j - 1);
    // a space only between two words ("chan int"), so types read as written
    if (s !== "" && t.k === "ident" && prev?.k === "ident") s += " ";
    s += t.text;
  }
  return s;
};

export interface Param {
  readonly name: string;
  readonly type: string;
}

export interface FuncDecl {
  readonly file: string;
  readonly name: string;
  readonly method: boolean;
  readonly params: readonly Param[];
  readonly results: string;
  /** body tokens: (open brace, close brace) indices, or null for a declaration without a body */
  readonly body: readonly [number, number] | null;
  readonly line: number;
  readonly toks: readonly Tok[];
}

export interface ValueDecl {
  readonly file: string;
  readonly name: string;
  readonly kind: "var" | "const";
  readonly line: number;
  /** the initializer's tokens, when the spec has one */
  readonly init: readonly [number, number] | null;
  readonly toks: readonly Tok[];
}

export interface Import {
  readonly path: string;
  /** the name it is used by: the alias, else the path's last element that is not a version */
  readonly name: string;
  readonly line: number;
}

export interface GoFile {
  readonly name: string;
  readonly pkg: string;
  readonly pkgLine: number;
  readonly imports: readonly Import[];
  readonly funcs: readonly FuncDecl[];
  readonly values: readonly ValueDecl[];
  readonly toks: readonly Tok[];
}

/** The name a package path is used by when imported without an alias (gno's LastPathElement). */
export function importName(path: string): string {
  const parts = path.split("/");
  let last = parts[parts.length - 1] ?? "";
  if (/^v(?:0|[1-9]\d*)$/u.test(last) && parts.length > 1) last = parts[parts.length - 2] ?? last;
  return last;
}

function params(toks: readonly Tok[], open: number, close: number): Param[] {
  const pieces = splitTop(toks, open + 1, close, ",").map(([a, b]) => {
    const first = at(toks, a);
    const second = at(toks, a + 1);
    // "name Type": an identifier then something other than a qualifier dot
    if (b - a >= 2 && first?.k === "ident" && !(second?.k === "op" && second.text === ".")) {
      return { name: first.text, type: textOf(toks, a + 1, b) };
    }
    return { name: "", type: textOf(toks, a, b) };
  });
  // "a, b int": a bare name takes the type of the next named piece
  const named = pieces.some((p) => p.name !== "");
  const out: Param[] = [];
  let carry = "";
  for (let k = pieces.length - 1; k >= 0; k--) {
    const p = at(pieces, k);
    if (!p) continue;
    if (p.name !== "") carry = p.type;
    out.unshift(named && p.name === "" ? { name: p.type, type: carry } : p);
  }
  return out;
}

function valueSpecs(file: string, toks: readonly Tok[], kind: "var" | "const", from: number, to: number, into: ValueDecl[]): void {
  for (const [a, b] of splitTop(toks, from, to, ";")) {
    let j = a;
    const names: Tok[] = [];
    while (j < b) {
      const t = at(toks, j);
      if (t?.k !== "ident") break;
      names.push(t);
      j++;
      if (at(toks, j)?.text === ",") j++;
      else break;
    }
    let eq = -1;
    for (let k = j; k < b; k++) {
      const t = at(toks, k);
      if (t?.k === "op" && OPEN[t.text] !== undefined) {
        k = closing(toks, k);
        continue;
      }
      if (t?.k === "op" && t.text === "=") {
        eq = k;
        break;
      }
    }
    const inits = eq < 0 ? [] : splitTop(toks, eq + 1, b, ",");
    names.forEach((t, idx) => {
      const init = inits.length === names.length ? inits[idx] : inits.length === 1 && names.length === 1 ? inits[0] : undefined;
      into.push({ file, name: t.text, kind, line: t.line, init: init ?? null, toks });
    });
  }
}

/** The top-level declarations of one file. */
export function readFile(name: string, src: string): GoFile {
  const toks = tokenize(src);
  let pkg = "";
  let pkgLine = 0;
  const imports: Import[] = [];
  const funcs: FuncDecl[] = [];
  const values: ValueDecl[] = [];
  const importSpec = (a: number, b: number): void => {
    const strAt = toks.slice(a, b).findIndex((t) => t.k === "str");
    if (strAt < 0) return;
    const lit = at(toks, a + strAt);
    if (!lit) return;
    const alias = strAt > 0 ? at(toks, a)?.text ?? "" : "";
    imports.push({ path: lit.value, name: alias !== "" ? alias : importName(lit.value), line: lit.line });
  };
  for (let i = 0; i < toks.length; i++) {
    const t = at(toks, i);
    if (!t || t.k !== "ident") continue;
    const next = at(toks, i + 1);
    switch (t.text) {
      case "package":
        pkg = next?.text ?? "";
        pkgLine = t.line;
        i++;
        break;
      case "import": {
        if (next?.text === "(") {
          const end = closing(toks, i + 1);
          for (const [a, b] of splitTop(toks, i + 2, end, ";")) importSpec(a, b);
          i = end;
        } else {
          let e = i + 1;
          while (e < toks.length && at(toks, e)?.text !== ";") e++;
          importSpec(i + 1, e);
          i = e;
        }
        break;
      }
      case "var":
      case "const": {
        if (next?.text === "(") {
          const end = closing(toks, i + 1);
          valueSpecs(name, toks, t.text, i + 2, end, values);
          i = end;
        } else {
          let e = i + 1;
          while (e < toks.length && !(at(toks, e)?.text === ";" && at(toks, e)?.k === "op")) {
            const x = at(toks, e);
            e = x?.k === "op" && OPEN[x.text] !== undefined ? closing(toks, e) + 1 : e + 1;
          }
          valueSpecs(name, toks, t.text, i + 1, e, values);
          i = e;
        }
        break;
      }
      case "type": {
        let e = i + 1;
        while (e < toks.length && at(toks, e)?.text !== ";") {
          const x = at(toks, e);
          e = x?.k === "op" && OPEN[x.text] !== undefined ? closing(toks, e) + 1 : e + 1;
        }
        i = e;
        break;
      }
      case "func": {
        let j = i + 1;
        let method = false;
        if (at(toks, j)?.text === "(") {
          method = true;
          j = closing(toks, j) + 1;
        }
        const fname = at(toks, j);
        if (fname?.k !== "ident") break;
        j++;
        if (at(toks, j)?.text === "[") j = closing(toks, j) + 1; // type parameters
        if (at(toks, j)?.text !== "(") break;
        const pClose = closing(toks, j);
        const ps = params(toks, j, pClose);
        let k = pClose + 1;
        const rStart = k;
        while (k < toks.length && at(toks, k)?.text !== "{" && at(toks, k)?.text !== ";") {
          const x = at(toks, k);
          k = x?.k === "op" && (x.text === "(" || x.text === "[") ? closing(toks, k) + 1 : k + 1;
        }
        const results = textOf(toks, rStart, k);
        let body: [number, number] | null = null;
        if (at(toks, k)?.text === "{") {
          const end = closing(toks, k);
          body = [k, end];
          k = end;
        }
        funcs.push({ file: name, name: fname.text, method, params: ps, results, body, line: fname.line, toks });
        i = k;
        break;
      }
      default:
        break;
    }
  }
  return { name, pkg, pkgLine, imports, funcs, values, toks };
}

/** A value inside a composite literal, as far as the lint needs to know it. */
export type Node =
  | { readonly t: "str"; readonly v: string; readonly line: number }
  | { readonly t: "comp"; readonly type: string; readonly fields: ReadonlyMap<string, Node>; readonly elems: readonly Node[]; readonly line: number }
  | { readonly t: "expr"; readonly text: string; readonly line: number };

/** String constants by name, so Scene: scene and "a" + b read as their values. */
export type Consts = ReadonlyMap<string, string>;

/** The value of toks[from, to): a string (literals and string constants joined by +), a composite literal, or other. */
export function parseNode(toks: readonly Tok[], from: number, to: number, consts: Consts = new Map()): Node {
  const line = at(toks, from)?.line ?? 0;
  // "a" + "b" + name
  const parts = splitTop(toks, from, to, "+");
  let s = "";
  let isStr = parts.length > 0;
  for (const [a, b] of parts) {
    const t = at(toks, a);
    if (b - a === 1 && t?.k === "str") s += t.value;
    else if (b - a === 1 && t?.k === "ident" && consts.has(t.text)) s += consts.get(t.text) ?? "";
    else isStr = false;
    if (!isStr) break;
  }
  if (isStr) return { t: "str", v: s, line };
  // Type{…} or {…}: the last token closes a brace whose opening ends the type
  const last = at(toks, to - 1);
  if (last?.k === "op" && last.text === "}") {
    let open = -1;
    for (let j = from; j < to; j++) {
      if (at(toks, j)?.text === "{" && closing(toks, j) === to - 1) {
        open = j;
        break;
      }
      const x = at(toks, j);
      if (x?.k === "op" && (x.text === "(" || x.text === "[")) j = closing(toks, j);
    }
    const typeToks = open - from;
    const plainType = open >= 0 && toks.slice(from, open).every((x) => x.k === "ident" || (x.k === "op" && (x.text === "." || x.text === "[" || x.text === "]" || x.text === "*")));
    if (open >= 0 && (typeToks === 0 || plainType)) {
      const fields = new Map<string, Node>();
      const elems: Node[] = [];
      for (const [a, b] of splitTop(toks, open + 1, to - 1, ",")) {
        let a2 = a;
        let b2 = b;
        while (a2 < b2 && at(toks, a2)?.auto) a2++;
        while (b2 > a2 && at(toks, b2 - 1)?.auto) b2--;
        if (a2 >= b2) continue;
        const key = at(toks, a2);
        if (key?.k === "ident" && at(toks, a2 + 1)?.text === ":") fields.set(key.text, parseNode(toks, a2 + 2, b2, consts));
        else elems.push(parseNode(toks, a2, b2, consts));
      }
      return { t: "comp", type: textOf(toks, from, open), fields, elems, line };
    }
  }
  return { t: "expr", text: textOf(toks, from, to), line };
}

/** The end of the expression starting at `from`: the first depth-0 , ; ) } or ] after it. */
export function exprEnd(toks: readonly Tok[], from: number): number {
  for (let j = from; j < toks.length; j++) {
    const t = at(toks, j);
    if (t?.k !== "op") continue;
    if (OPEN[t.text] !== undefined) {
      j = closing(toks, j);
      continue;
    }
    if (t.text === "," || t.text === ";" || t.text === ")" || t.text === "}" || t.text === "]") return j;
  }
  return toks.length;
}
