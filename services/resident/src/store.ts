// The resident's local records, next to its state file: memory.json (what
// it remembers between runs), counters.json (today's actions and spend),
// journal.jsonl (every decision, action, refusal and stop) and
// travelogue.md (its map of the Warren, for people to read). None of them
// holds a key. Player text in them is data, as everywhere else.

import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { emptyMemory, routesFrom, type Memory } from "./observe.ts";

export interface Counters {
  /** UTC day, yyyy-mm-dd. */
  readonly day: string;
  readonly actions: number;
  readonly spentUgnot: string;
}

export interface Store {
  loadMemory(): Promise<Memory>;
  saveMemory(m: Memory): Promise<void>;
  loadCounters(): Promise<Counters | null>;
  saveCounters(c: Counters): Promise<void>;
  journal(entry: Readonly<Record<string, unknown>>): Promise<void>;
  travelogue(markdown: string): Promise<void>;
}

const json = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

async function writeAtomic(path: string, body: string): Promise<void> {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, body, { mode: 0o600 });
  await rename(tmp, path);
}

function memoryOf(v: unknown): Memory {
  const m = v as Partial<Memory> | null;
  if (!m || m.version !== 1) return emptyMemory();
  return {
    version: 1,
    greeted: typeof m.greeted === "object" ? m.greeted : {},
    handled: Array.isArray(m.handled) ? m.handled.filter((x) => typeof x === "string") : [],
    history: Array.isArray(m.history) ? m.history : [],
    rooms: typeof m.rooms === "object" ? m.rooms : {},
    lastActionAt: typeof m.lastActionAt === "number" ? m.lastActionAt : 0,
    blocked: Array.isArray(m.blocked) ? m.blocked.filter((x) => typeof x === "string") : [],
  };
}

export function fileStore(dir: string): Store {
  const ready = mkdir(dir, { recursive: true, mode: 0o700 });
  return {
    async loadMemory() {
      await ready;
      return memoryOf(await readJson(join(dir, "memory.json")));
    },
    async saveMemory(m) {
      await ready;
      await writeAtomic(join(dir, "memory.json"), `${json(m)}\n`);
    },
    async loadCounters() {
      await ready;
      const c = (await readJson(join(dir, "counters.json"))) as Partial<Counters> | null;
      return c && typeof c.day === "string" && typeof c.actions === "number" && typeof c.spentUgnot === "string"
        ? { day: c.day, actions: c.actions, spentUgnot: c.spentUgnot }
        : null;
    },
    async saveCounters(c) {
      await ready;
      await writeAtomic(join(dir, "counters.json"), `${json(c)}\n`);
    },
    async journal(entry) {
      await ready;
      await appendFile(join(dir, "journal.jsonl"), `${json({ t: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 });
    },
    async travelogue(markdown) {
      await ready;
      await writeAtomic(join(dir, "travelogue.md"), markdown);
    },
  };
}

/** An in-memory store, for tests. */
export function memoryStore(): Store & { readonly entries: Record<string, unknown>[]; memory: Memory; counters: Counters | null; markdown: string } {
  const s = {
    entries: [] as Record<string, unknown>[],
    memory: emptyMemory(),
    counters: null as Counters | null,
    markdown: "",
    loadMemory: () => Promise.resolve(structuredClone(s.memory)),
    saveMemory: (m: Memory) => { s.memory = structuredClone(m); return Promise.resolve(); },
    loadCounters: () => Promise.resolve(s.counters),
    saveCounters: (c: Counters) => { s.counters = c; return Promise.resolve(); },
    journal: (e: Readonly<Record<string, unknown>>) => { s.entries.push(JSON.parse(json(e)) as Record<string, unknown>); return Promise.resolve(); },
    travelogue: (md: string) => { s.markdown = md; return Promise.resolve(); },
  };
  return s;
}

/** The travelogue as Markdown: every room seen, its exits, what it answers to, notes, and how to get there from the spawn side. */
export function travelogueMarkdown(name: string, mem: Memory, here: string): string {
  const rooms = Object.values(mem.rooms).sort((a, b) => a.firstVisit.localeCompare(b.firstVisit));
  const routes = new Map(routesFrom(here, mem.rooms, mem.blocked).map((r) => [r.slug, r.steps]));
  const lines = [`# ${name}'s travelogue`, "", `${String(rooms.length)} rooms lit so far. Written by a declared AI resident from what each room says.`, ""];
  for (const r of rooms) {
    lines.push(`## ${r.title || r.slug} (\`${r.slug}\`)`, "");
    if (r.blurb) lines.push(`> ${r.blurb}`, "");
    lines.push(`- Exits: ${r.exits.length > 0 ? r.exits.map((e) => `${e.dir} to ${mem.rooms[e.slug]?.title ?? e.slug}`).join("; ") : "none"}`);
    if (r.verbs.length > 0) lines.push(`- Answers to: ${r.verbs.join(", ")}`);
    lines.push(`- Visits: ${String(r.visits)}; first ${r.firstVisit.slice(0, 16)}Z, last ${r.lastVisit.slice(0, 16)}Z`);
    const way = r.slug === here ? "you are here" : routes.has(r.slug) ? routes.get(r.slug)?.join(", ") : "";
    if (way) lines.push(`- From where ${name} stands now: ${way}`);
    for (const n of r.notes) lines.push(`- Note: ${n}`);
    lines.push("");
  }
  return lines.join("\n");
}
