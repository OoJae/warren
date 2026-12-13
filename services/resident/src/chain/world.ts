// The world's free reads (vm/qeval), parsed defensively: every string in
// them is whatever some player or room wrote, so each one is cleaned and
// capped here, and nothing in a read is trusted to have the right shape.
// Reads cost the bot nothing; only Do (chain/sender.ts) is a transaction.

import { cleanChainText, parseGnoResults, type Rpc } from "@warren/session-signer";

export interface ExitView {
  readonly dir: string;
  readonly slug: string;
  readonly path: string;
}

export type LogKind = "say" | "emote" | "solved" | "echo";

/** One line of a room's log: what players said and did there, and the room's own narration (echo). */
export interface LogEntry {
  readonly h: number;
  /** The speaker; "" for an echo (the room's words). */
  readonly name: string;
  readonly kind: LogKind;
  readonly text: string;
  /** A declared AI resident said it (the world shows "name [AI]"). */
  readonly agent: boolean;
  /** echo only: the player whose command made the room say it. */
  readonly by: string;
}

export interface Presence {
  readonly name: string;
  readonly agent: boolean;
}

export interface RoomView {
  readonly path: string;
  readonly slug: string;
  readonly title: string;
  readonly blurb: string;
  readonly verbs: readonly string[];
  readonly exits: readonly ExitView[];
  readonly here: readonly Presence[];
  readonly hereCount: number;
  readonly floor: readonly string[];
  readonly log: readonly LogEntry[];
  readonly listed: boolean;
  readonly open: boolean;
  readonly handler: boolean;
  readonly describe: boolean;
}

export interface ResidentView {
  readonly kind: string;
  readonly model: string;
  readonly operator: string;
  /** The session key the operator declared for the agent ("" if none). */
  readonly session: string;
  readonly declared: number;
}

export interface PlayerView {
  readonly name: string;
  readonly address: string;
  /** The path and slug of the room the player stands in. */
  readonly room: string;
  readonly slug: string;
  readonly inventory: readonly string[];
  readonly solves: number;
  readonly commands: number;
  readonly joined: number;
  readonly last: number;
  readonly resident: ResidentView | null;
}

export interface WorldView {
  readonly path: string;
  readonly spawn: string;
  readonly successor: string;
  readonly rooms: number;
  readonly players: number;
  readonly height: number;
}

type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): J => (isObj(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Free text: line breaks and tabs become spaces, controls and bidi overrides go, then a cap. */
const text = (v: unknown, max = 300): string => (typeof v === "string" ? cleanChainText(v.replace(/[\r\n\t]+/gu, " "), max) : "");
const int = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) ? v : 0);
const flag = (v: unknown): boolean => v === true;
/** Identifiers (slugs, exit names, verbs, player names): short, plain, lowercase. */
const ident = (v: unknown): string => {
  const s = typeof v === "string" ? v : "";
  return /^[a-z0-9][a-z0-9_.-]{0,63}$/u.test(s) ? s : "";
};
const path = (v: unknown): string => {
  const s = typeof v === "string" ? v : "";
  return /^gno\.land\/r\/[a-z0-9_./-]{1,200}$/u.test(s) ? s : "";
};
const address = (v: unknown): string => {
  const s = typeof v === "string" ? v : "";
  return /^g1[02-9ac-hj-np-z]{38}$/u.test(s) ? s : "";
};

const LOG_KINDS: readonly LogKind[] = ["say", "emote", "solved", "echo"];

export function parseRoom(json: string): RoomView | null {
  const r = obj(JSON.parse(json) as unknown);
  const slug = ident(r["slug"]);
  if (slug === "") return null;
  return {
    path: path(r["path"]),
    slug,
    title: text(r["title"], 80),
    blurb: text(r["blurb"], 400),
    verbs: list(r["verbs"]).map(ident).filter((v) => v !== ""),
    exits: list(r["exits"]).map((e) => {
      const x = obj(e);
      return { dir: ident(x["dir"]), slug: ident(x["slug"]), path: path(x["to"]) };
    }).filter((e) => e.dir !== ""),
    here: list(r["here"]).map((h) => ({ name: ident(obj(h)["name"]), agent: flag(obj(h)["agent"]) })).filter((h) => h.name !== ""),
    hereCount: int(r["hereCount"]),
    floor: list(r["floor"]).map((f) => text(obj(f)["name"], 60)).filter((n) => n !== ""),
    log: list(r["log"]).flatMap((e): LogEntry[] => {
      const x = obj(e);
      const kind = LOG_KINDS.find((k) => k === x["kind"]);
      if (kind === undefined) return [];
      return [{ h: int(x["h"]), name: ident(x["name"]), kind, text: text(x["text"], 200), agent: flag(x["agent"]), by: ident(x["by"]) }];
    }),
    listed: flag(r["listed"]),
    open: flag(r["open"]),
    handler: flag(r["handler"]),
    describe: flag(r["describe"]),
  };
}

export function parsePlayer(json: string): PlayerView | null {
  const p = obj(JSON.parse(json) as unknown);
  const name = ident(p["name"]);
  if (name === "") return null;
  const res = p["resident"];
  return {
    name,
    address: address(p["address"]),
    room: path(p["room"]),
    slug: ident(p["slug"]),
    inventory: list(p["inventory"]).map((i) => text(obj(i)["name"], 60)).filter((n) => n !== ""),
    solves: int(p["solves"]),
    commands: int(p["commands"]),
    joined: int(p["joined"]),
    last: int(p["last"]),
    resident: isObj(res)
      ? { kind: ident(res["kind"]), model: text(res["model"], 48), operator: text(res["operator"], 48), session: address(res["session"]), declared: int(res["declared"]) }
      : null,
  };
}

export function parseWorld(json: string): WorldView {
  const w = obj(JSON.parse(json) as unknown);
  return {
    path: path(w["path"]),
    spawn: path(w["spawn"]),
    successor: typeof w["successor"] === "string" ? w["successor"].slice(0, 200) : "",
    rooms: int(w["rooms"]),
    players: int(w["players"]),
    height: int(w["height"]),
  };
}

export interface WorldReader {
  /** A world read: `<world>.<expr>` through vm/qeval, as the string it returns. */
  qeval(expr: string): Promise<string>;
  world(): Promise<WorldView>;
  /** By name or address; null if there is no such player. */
  player(who: string): Promise<PlayerView | null>;
  /** By slug or path; null if there is no such room. */
  room(ref: string): Promise<RoomView | null>;
}

/** Quote a read's argument as a Go string literal (names, slugs, paths and addresses are plain ASCII). */
function arg(s: string): string {
  if (!/^[a-zA-Z0-9_./-]{1,200}$/u.test(s)) throw new RangeError("not a plain name, slug, path or address");
  return `"${s}"`;
}

export function worldReader(rpc: Rpc, world: string): WorldReader {
  async function qeval(expr: string): Promise<string> {
    const { data } = await rpc.abciQuery("vm/qeval", new TextEncoder().encode(`${world}.${expr}`));
    return parseGnoResults(data)[0] ?? "";
  }
  return {
    qeval,
    async world() {
      return parseWorld(await qeval("WorldJSON()"));
    },
    async player(who) {
      const s = await qeval(`PlayerJSON(${arg(who)})`);
      return s === "null" || s === "" ? null : parsePlayer(s);
    },
    async room(ref) {
      const s = await qeval(`RoomJSON(${arg(ref)})`);
      return s === "null" || s === "" ? null : parseRoom(s);
    },
  };
}
