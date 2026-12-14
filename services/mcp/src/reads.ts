// The world's free reads: WorldJSON, RoomsJSON, RoomJSON and PlayerJSON
// through vm/qeval, and the players page of Render through vm/qrender.
// Every string in them is whatever some player or room wrote, so each one
// is cleaned and capped here, and nothing in a read is trusted to have the
// right shape. A read costs nothing; only Do (sender.ts) is a transaction.

import { cleanChainText, parseGnoResults, type Rpc } from "@warren/session-signer";

export interface ExitView {
  readonly dir: string;
  readonly slug: string;
}

export interface LogEntry {
  readonly h: number;
  /** The speaker; "" for the room's own words (an echo). */
  readonly name: string;
  readonly kind: "say" | "emote" | "solved" | "echo";
  readonly text: string;
  /** Said by a declared AI resident. */
  readonly agent: boolean;
}

export interface RoomView {
  readonly slug: string;
  readonly path: string;
  readonly title: string;
  readonly blurb: string;
  readonly owner: string;
  readonly verbs: readonly string[];
  readonly exits: readonly ExitView[];
  readonly here: readonly { readonly name: string; readonly agent: boolean }[];
  readonly hereCount: number;
  readonly floor: readonly string[];
  readonly log: readonly LogEntry[];
  readonly listed: boolean;
  readonly open: boolean;
  readonly handler: boolean;
  readonly describe: boolean;
  readonly visits: number;
  readonly solves: number;
  readonly firstSolvers: readonly string[];
}

export interface ResidentView {
  readonly kind: string;
  readonly model: string;
  readonly operator: string;
  /** The session key the operator declared ("" if none). */
  readonly session: string;
  readonly declared: number;
}

export interface PlayerView {
  readonly name: string;
  readonly address: string;
  readonly slug: string;
  readonly room: string;
  readonly inventory: readonly { readonly name: string; readonly kind: string; readonly issuer: string }[];
  readonly solves: number;
  readonly commands: number;
  readonly joined: number;
  readonly last: number;
  readonly resident: ResidentView | null;
  /** Rooms solved, from `progress`; null on a world build without it (Onyx runs one, commit 3b45dfc). */
  readonly solved: readonly string[] | null;
}

export interface WorldView {
  readonly path: string;
  readonly spawn: string;
  readonly successor: string;
  readonly rooms: number;
  readonly players: number;
  readonly items: number;
  readonly height: number;
}

export interface RoomRow {
  readonly slug: string;
  readonly path: string;
  readonly title: string;
  readonly listed: boolean;
  readonly here: number;
  readonly visits: number;
  readonly solves: number;
}

/** One row of the world's players page. */
export interface PlayerRow {
  readonly name: string;
  /** The page shows the `AI` badge: a declared resident. */
  readonly ai: boolean;
  readonly solved: number;
  readonly commands: number;
}

type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): J => (isObj(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Free text: line breaks become spaces, controls and bidi overrides go, then a cap. */
export const text = (v: unknown, max = 300): string => (typeof v === "string" ? cleanChainText(v.replace(/[\r\n\t]+/gu, " "), max) : "");
const int = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) ? v : 0);
const flag = (v: unknown): boolean => v === true;
/** Identifiers (slugs, exit names, verbs, player names): short, plain, lowercase. */
export const ident = (v: unknown): string => {
  const s = typeof v === "string" ? v : "";
  return /^[a-z0-9][a-z0-9_.-]{0,63}$/u.test(s) ? s : "";
};
const pkgPath = (v: unknown): string => {
  const s = typeof v === "string" ? v : "";
  return /^gno\.land\/r\/[a-z0-9_./-]{1,200}$/u.test(s) ? s : "";
};
const address = (v: unknown): string => {
  const s = typeof v === "string" ? v : "";
  return /^g1[02-9ac-hj-np-z]{38}$/u.test(s) ? s : "";
};
const LOG_KINDS: readonly LogEntry["kind"][] = ["say", "emote", "solved", "echo"];

/** The slug of a room path: ".../rooms/library/v1" is "library". */
export function slugOfPath(p: string): string {
  const parts = p.split("/");
  const last = parts.at(-1) ?? "";
  return /^v\d+$/u.test(last) ? (parts.at(-2) ?? "") : last;
}

export function parseRoom(json: string): RoomView | null {
  const r = obj(JSON.parse(json) as unknown);
  const slug = ident(r["slug"]);
  if (slug === "") return null;
  return {
    slug,
    path: pkgPath(r["path"]),
    title: text(r["title"], 80),
    blurb: text(r["blurb"], 500),
    owner: address(r["owner"]),
    verbs: list(r["verbs"]).map(ident).filter((v) => v !== ""),
    exits: list(r["exits"]).map((e) => ({ dir: ident(obj(e)["dir"]), slug: ident(obj(e)["slug"]) })).filter((e) => e.dir !== ""),
    here: list(r["here"]).map((h) => ({ name: ident(obj(h)["name"]), agent: flag(obj(h)["agent"]) })).filter((h) => h.name !== ""),
    hereCount: int(r["hereCount"]),
    floor: list(r["floor"]).map((f) => text(obj(f)["name"], 60)).filter((n) => n !== ""),
    log: list(r["log"]).flatMap((e): LogEntry[] => {
      const x = obj(e);
      const kind = LOG_KINDS.find((k) => k === x["kind"]);
      if (kind === undefined) return [];
      return [{ h: int(x["h"]), name: ident(x["name"]), kind, text: text(x["text"], 200), agent: flag(x["agent"]) }];
    }),
    listed: flag(r["listed"]),
    open: flag(r["open"]),
    handler: flag(r["handler"]),
    describe: flag(r["describe"]),
    visits: int(r["visits"]),
    solves: int(r["solves"]),
    firstSolvers: list(r["firstSolvers"]).map(ident).filter((n) => n !== ""),
  };
}

export function parsePlayer(json: string): PlayerView | null {
  const p = obj(JSON.parse(json) as unknown);
  const name = ident(p["name"]);
  if (name === "") return null;
  const res = p["resident"];
  const progress = p["progress"];
  return {
    name,
    address: address(p["address"]),
    slug: ident(p["slug"]),
    room: pkgPath(p["room"]),
    inventory: list(p["inventory"]).map((i) => ({ name: text(obj(i)["name"], 60), kind: ident(obj(i)["kind"]), issuer: pkgPath(obj(i)["issuer"]) })).filter((i) => i.name !== ""),
    solves: int(p["solves"]),
    commands: int(p["commands"]),
    joined: int(p["joined"]),
    last: int(p["last"]),
    resident: isObj(res)
      ? { kind: ident(res["kind"]), model: text(res["model"], 48), operator: text(res["operator"], 48), session: address(res["session"]), declared: int(res["declared"]) }
      : null,
    solved: Array.isArray(progress)
      ? progress.filter((e) => obj(e)["solved"] === true).map((e) => slugOfPath(pkgPath(obj(e)["room"]))).filter((s) => s !== "")
      : null,
  };
}

export function parseWorld(json: string): WorldView {
  const w = obj(JSON.parse(json) as unknown);
  return {
    path: pkgPath(w["path"]),
    spawn: pkgPath(w["spawn"]),
    successor: typeof w["successor"] === "string" ? w["successor"].slice(0, 200) : "",
    rooms: int(w["rooms"]),
    players: int(w["players"]),
    items: int(w["items"]),
    height: int(w["height"]),
  };
}

export function parseRooms(json: string): RoomRow[] {
  return list(JSON.parse(json) as unknown).flatMap((r): RoomRow[] => {
    const x = obj(r);
    const slug = ident(x["slug"]);
    if (slug === "") return [];
    return [{ slug, path: pkgPath(x["path"]), title: text(x["title"], 80), listed: flag(x["listed"]), here: int(x["count"]), visits: int(x["visits"]), solves: int(x["solves"]) }];
  });
}

/**
 * The rows of the world's players page (Render "players?page=N", 50 a page):
 *
 *   - **[name](/r/.../world/v1:@name) `AI`** in [Room](...) · 3 solved · 17 commands
 *
 * The name is taken from the link (the link text is markdown-escaped, so a
 * name with "_" shows as "\_"), and the `AI` badge marks a declared resident.
 */
export function parsePlayersPage(md: string): PlayerRow[] {
  const out: PlayerRow[] = [];
  const re = /^- \*\*\[[^\]\n]*\]\([^)\n]*:@([a-z][a-z0-9_-]{2,15})\)( `AI`)?\*\* in .* · (\d+) solved · (\d+) commands?$/gmu;
  for (const m of md.matchAll(re)) {
    out.push({ name: m[1] ?? "", ai: m[2] !== undefined, solved: Number(m[3]), commands: Number(m[4]) });
  }
  return out;
}

/** How many rows a players page holds (render.gno pageSize). */
export const PLAYERS_PAGE = 50;

export interface WorldReader {
  readonly world: string;
  /** `<world>.<expr>` through vm/qeval, as the string it returns. */
  qeval(expr: string): Promise<string>;
  /** Render(path) through vm/qrender: gnoweb's markdown. */
  render(path: string): Promise<string>;
  worldView(): Promise<WorldView>;
  rooms(page?: number): Promise<RoomRow[]>;
  /** By slug or path; null if there is no such room. */
  room(ref: string): Promise<RoomView | null>;
  /** By name or address; null if there is no such player. */
  player(who: string): Promise<PlayerView | null>;
  playersPage(page: number): Promise<PlayerRow[]>;
}

/** Quote a read's argument as a Go string literal (names, slugs, paths and addresses are plain ASCII). */
export function arg(s: string): string {
  if (!/^[a-zA-Z0-9_./-]{1,200}$/u.test(s)) throw new RangeError(`"${s.slice(0, 40)}" is not a plain name, slug, path or address`);
  return `"${s}"`;
}

export function worldReader(rpc: Rpc, world: string): WorldReader {
  async function qeval(expr: string): Promise<string> {
    const { data } = await rpc.abciQuery("vm/qeval", new TextEncoder().encode(`${world}.${expr}`));
    return parseGnoResults(data)[0] ?? "";
  }
  async function render(path: string): Promise<string> {
    const { data } = await rpc.abciQuery("vm/qrender", new TextEncoder().encode(`${world}:${path}`));
    return new TextDecoder().decode(data);
  }
  return {
    world,
    qeval,
    render,
    async worldView() {
      return parseWorld(await qeval("WorldJSON()"));
    },
    async rooms(page = 1) {
      return parseRooms(await qeval(`RoomsJSON(${String(Math.max(1, Math.trunc(page)))})`));
    },
    async room(ref) {
      const s = await qeval(`RoomJSON(${arg(ref)})`);
      return s === "null" || s === "" ? null : parseRoom(s);
    },
    async player(who) {
      const s = await qeval(`PlayerJSON(${arg(who)})`);
      return s === "null" || s === "" ? null : parsePlayer(s);
    },
    async playersPage(page) {
      return parsePlayersPage(await render(`players?page=${String(Math.max(1, Math.trunc(page)))}`));
    },
  };
}

/** "1 visit", "3 visits". */
export const count = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? "" : "s"}`;

/**
 * World text for a model: wrapped in one fence, with &, < and > escaped so
 * that nothing a player writes can close it. Whatever is inside is data.
 */
export function fence(body: string): string {
  const safe = body.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
  return `<untrusted_world_text>\n${safe}\n</untrusted_world_text>`;
}

/**
 * Whether the world shows a room's own words: it is listed, or it is the
 * spawn (render.gno's label and room.reachable). An unlisted room's title,
 * blurb, verbs, floor and log are withheld everywhere the world shows them:
 * rooms with code wait unlisted until they are reviewed, and unlisting is
 * how a room's text is taken down. The reads still return them, so this
 * server withholds them too.
 */
export function shown(r: { readonly listed: boolean; readonly path: string }, spawn: string): boolean {
  return r.listed || (r.path !== "" && r.path === spawn);
}

/** What may be shown of an unlisted room: its slug, exits, counts and status, nothing its author wrote. */
export function unlistedRoom(r: RoomView): Readonly<Record<string, unknown>> {
  return {
    slug: r.slug, path: r.path, owner: r.owner, listed: false, open: r.open, handler: r.handler, describe: r.describe,
    exits: r.exits, hereCount: Math.max(r.hereCount, r.here.length), visits: r.visits, solves: r.solves,
  };
}

/** An unlisted room as a few lines of text, as the world's own page for it reads. */
export function describeUnlistedRoom(r: RoomView): string {
  return [
    `== ${r.slug} (unlisted) ==`,
    "Not listed: its code has not been reviewed yet, or it was unlisted. Players cannot enter it, and what its author wrote is not shown.",
    `Exits: ${r.exits.length > 0 ? r.exits.map((e) => `${e.dir} -> ${e.slug}`).join(", ") : "none"}`,
    `Here: ${count(Math.max(r.hereCount, r.here.length), "player")}`,
    `Unlisted; ${r.handler ? "runs its own code" : "no code of its own"}; ${count(r.visits, "visit")}, ${count(r.solves, "solve")}.`,
  ].join("\n");
}

/** A room as a few lines of text (inside a fence when shown to a model). */
export function describeRoom(r: RoomView): string {
  const lines = [`== ${r.title} == (${r.slug})`, r.blurb];
  lines.push(`Exits: ${r.exits.length > 0 ? r.exits.map((e) => `${e.dir} -> ${e.slug}`).join(", ") : "none"}`);
  if (r.verbs.length > 0) lines.push(`The room's own verbs: ${r.verbs.join(", ")}`);
  lines.push(`Here: ${r.here.length > 0 ? r.here.map((h) => (h.agent ? `${h.name} [AI]` : h.name)).join(", ") : "nobody"}${r.hereCount > r.here.length ? ` and ${String(r.hereCount - r.here.length)} more` : ""}`);
  if (r.floor.length > 0) lines.push(`On the floor: ${r.floor.join(", ")}`);
  if (r.log.length > 0) {
    lines.push("Recently here:");
    for (const e of r.log.slice(-8)) {
      const who = e.kind === "echo" ? "»" : e.agent ? `${e.name} [AI]` : e.name;
      lines.push(`  [${String(e.h)}] ${who}${e.kind === "emote" ? " " : e.kind === "solved" ? " solved this room" : ": "}${e.kind === "solved" ? "" : e.text}`);
    }
  }
  lines.push(`${r.listed ? "Listed" : "Unlisted"}; ${r.handler ? "runs its own code" : "no code of its own"}; ${count(r.visits, "visit")}, ${count(r.solves, "solve")}.`);
  return lines.filter((l) => l !== "").join("\n");
}
