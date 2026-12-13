// The directory of rooms a watcher keeps: each room's path, slug, owner and
// whether it is listed. It starts from the world's free reads (RoomsJSON,
// page by page) and is kept current by the world's events (Register,
// Transfer, Listed), so a watcher that reads history needs no reads at all.

import type { WorldEvent } from "./events.ts";
import type { Rpc } from "./rpc.ts";

export interface RoomInfo {
  readonly path: string;
  slug: string;
  owner: string;
  listed: boolean;
  title: string;
  /** from RoomJSON: the room registered a handler or a describe func; undefined until read */
  hasCode?: boolean;
}

/** The last path segment that is not a version ("v1"), as a fallback name. */
function guessSlug(path: string): string {
  const parts = path.split("/").filter((p) => p !== "" && !/^v\d+$/.test(p));
  return parts.at(-1) ?? path;
}

export class RoomBook {
  private readonly byPath = new Map<string, RoomInfo>();
  private readonly bySlug = new Map<string, string>();
  readonly world: string;

  constructor(world: string) {
    this.world = world;
    // The Threshold is built into the world: its path is the world's own.
    this.put({ path: world, slug: "threshold", owner: "", listed: true, title: "The Threshold", hasCode: false });
  }

  put(r: RoomInfo): RoomInfo {
    const had = this.byPath.get(r.path);
    if (had) {
      Object.assign(had, r);
      this.bySlug.set(had.slug, had.path);
      return had;
    }
    this.byPath.set(r.path, r);
    this.bySlug.set(r.slug, r.path);
    return r;
  }

  /** A room by path or slug. */
  get(ref: string): RoomInfo | undefined {
    return this.byPath.get(ref) ?? this.byPath.get(this.bySlug.get(ref) ?? "");
  }

  has(path: string): boolean {
    return this.byPath.has(path);
  }

  /** A known room, or a placeholder named after its path. */
  ensure(path: string): RoomInfo {
    return this.byPath.get(path) ?? this.put({ path, slug: guessSlug(path), owner: "", listed: false, title: "" });
  }

  all(): RoomInfo[] {
    return [...this.byPath.values()];
  }

  paths(): string[] {
    return [...this.byPath.keys()];
  }

  /** Keep up with the world's own record of its rooms. */
  apply(e: WorldEvent): void {
    switch (e.type) {
      case "Register":
        this.put({ path: e.attrs.room, slug: e.attrs.slug, owner: e.attrs.owner, listed: e.attrs.listed === "true", title: this.get(e.attrs.room)?.title ?? "" });
        break;
      case "Transfer":
        this.ensure(e.attrs.room).owner = e.attrs.to;
        break;
      case "Listed":
        this.ensure(e.attrs.room).listed = e.attrs.listed === "true";
        break;
      default:
        break;
    }
  }

  /** Read the whole directory (RoomsJSON, 100 rooms a page). */
  async load(rpc: Rpc): Promise<void> {
    for (let page = 1; page < 10_000; page++) {
      const raw = await rpc.qeval(this.world, `RoomsJSON(${String(page)})`);
      const rooms = JSON.parse(raw || "[]") as { path: string; slug: string; owner: string; listed: boolean; title: string }[];
      for (const r of rooms) this.put({ path: r.path, slug: r.slug, owner: r.owner, listed: r.listed, title: r.title });
      if (rooms.length < 100) return;
    }
  }

  /** Whether each room brings code (RoomJSON's handler and describe), for the rooms not read yet. */
  async loadCode(rpc: Rpc, paths: readonly string[]): Promise<void> {
    for (const p of paths) {
      const r = this.byPath.get(p);
      if (r === undefined || r.hasCode !== undefined) continue;
      try {
        const j = JSON.parse((await rpc.qeval(this.world, `RoomJSON(${JSON.stringify(p)})`)) || "null") as {
          handler?: boolean;
          describe?: boolean;
          title?: string;
        } | null;
        if (j === null) continue;
        r.hasCode = j.handler === true || j.describe === true;
        if (j.title !== undefined && r.title === "") r.title = j.title;
      } catch {
        // a read that fails leaves it unknown
      }
    }
  }
}
