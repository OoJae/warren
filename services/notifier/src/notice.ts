// From a world event to the notices it should send: which subscriptions it
// matches, and what each says. A notice keeps the notifier's own words and
// the players' words apart (Part), so that every sink can escape exactly
// the players' words for its own medium.

import { gnot, ugnotOf, type RoomBook, type WorldEvent, type WorldEventType } from "@warren/feed";
import type { Subscription } from "./config.ts";
import type { Ring } from "./state.ts";

/** t: the notifier's own text; u: text from the chain, which players and room authors control. */
export type Part = { readonly t: string } | { readonly u: string; readonly max?: number };

export interface Notice {
  /** the event's id: "<tx hash>#<event index>" */
  readonly id: string;
  readonly type: WorldEventType;
  readonly subscription: string;
  readonly headline: string;
  readonly parts: readonly Part[];
  /** the event's attributes, as emitted (untrusted) */
  readonly attrs: Readonly<Record<string, string>>;
  readonly room: { readonly path: string; readonly slug: string; readonly owner: string } | null;
  readonly height: number;
  readonly tx: string;
  readonly caller: string;
  /** the room's record on gnoweb, when there is a room */
  readonly url: string | null;
}

/** The rooms an event is about, for matching: a dig is about the room it leads into. */
export function roomsOf(e: WorldEvent): string[] {
  switch (e.type) {
    case "Dig":
    case "Undig":
      return [e.attrs.to];
    case "Join":
    case "Leave":
    case "Resident":
    case "Policy":
    case "PolicyOffer":
    case "Successor":
    case "SuccessorOffer":
      return [];
    default:
      return [e.attrs.room];
  }
}

export class Matcher {
  private readonly subs: readonly Subscription[];
  private readonly book: RoomBook;
  private readonly visits: Ring;
  private readonly gnoweb: string;

  constructor(subs: readonly Subscription[], book: RoomBook, visits: Ring, gnoweb: string) {
    this.subs = subs;
    this.book = book;
    this.visits = visits;
    this.gnoweb = gnoweb.replace(/\/+$/, "");
  }

  /** The notices an event sends, one per sink (the first subscription that routes it there words it). */
  match(e: WorldEvent): { sink: string; notice: Notice }[] {
    this.book.apply(e);
    let first = true;
    if (e.type === "Enter") {
      const key = `${e.attrs.room}|${e.attrs.name}`;
      first = !this.visits.has(key);
      this.visits.add(key);
    }
    const rooms = roomsOf(e);
    const out: { sink: string; notice: Notice }[] = [];
    const taken = new Set<string>();
    for (const s of this.subs) {
      if (!s.events.includes(e.type)) continue;
      if (e.type === "Enter" && s.firstVisitOnly && !first) continue;
      if (!s.includeOwn && s.owners.includes(e.caller)) continue;
      if (s.rooms.length > 0 || s.owners.length > 0) {
        const wanted = new Set(s.rooms.map((r) => this.book.get(r)?.path ?? r));
        const hit = rooms.some((r) => wanted.has(r) || s.owners.includes(this.book.get(r)?.owner ?? ""));
        if (!hit) continue;
      }
      const sinks = s.sinks.filter((k) => !taken.has(k));
      if (sinks.length === 0) continue;
      const notice = this.word(e, s, first);
      for (const k of sinks) {
        taken.add(k);
        out.push({ sink: k, notice });
      }
    }
    return out;
  }

  private roomPart(path: string): Part {
    const r = this.book.get(path);
    return { u: r?.slug ?? path, max: 64 };
  }

  private url(path: string): string | null {
    const r = this.book.get(path);
    if (!r) return null;
    const world = this.book.world.replace(/^gno\.land/, "");
    return `${this.gnoweb}${world}:room/${encodeURIComponent(r.slug)}`;
  }

  /** What a notice says. */
  word(e: WorldEvent, s: Subscription, first: boolean): Notice {
    const room = roomsOf(e)[0];
    const info = room !== undefined ? this.book.get(room) : undefined;
    const by: Part = { u: e.caller, max: 64 };
    let headline: string;
    let parts: Part[];
    switch (e.type) {
      case "Solved":
        headline = "Someone escaped your room";
        parts = [{ u: e.attrs.name, max: 32 }, { t: " solved " }, this.roomPart(e.attrs.room), { t: "." }];
        break;
      case "Enter": {
        headline = first ? "New visitor" : "A visitor";
        parts = [{ u: e.attrs.name, max: 32 }, { t: " walked into " }, this.roomPart(e.attrs.room)];
        if (e.attrs.from !== "") parts.push({ t: " from " }, this.roomPart(e.attrs.from));
        else parts.push({ t: " (just joined)" });
        parts.push({ t: "." });
        break;
      }
      case "Tip":
        headline = "A tip";
        parts = [this.roomPart(e.attrs.room), { t: ` got a tip of ${gnot(ugnotOf(e.attrs.amount))} from ` }, by, { t: "." }];
        break;
      case "Dig":
        headline = "A new way in";
        parts = [by, { t: " dug a way into " }, this.roomPart(e.attrs.to), { t: " from " }, this.roomPart(e.attrs.from), { t: " (" }, { u: e.attrs.dir, max: 32 }, { t: ")." }];
        break;
      case "Flag":
        headline = "A room was flagged";
        parts = [{ u: e.attrs.name, max: 32 }, { t: " flagged " }, this.roomPart(e.attrs.room), { t: " for the stewards." }];
        break;
      case "Register":
        headline = "A new room";
        parts = [
          this.roomPart(e.attrs.room),
          { t: " (" },
          { u: e.attrs.room, max: 128 },
          { t: ") was registered by " },
          { u: e.attrs.owner, max: 64 },
          { t: e.attrs.listed === "true" ? ", listed." : ", unlisted until the stewards review its code." },
        ];
        break;
      case "Say":
      case "Emote":
        headline = e.type === "Say" ? "Someone spoke" : "Someone emoted";
        parts = [
          { u: e.attrs.name, max: 32 },
          { t: e.type === "Say" ? " said in " : " in " },
          this.roomPart(e.attrs.room),
          { t: e.type === "Say" ? ': "' : ": " },
          { u: e.attrs.text, max: 300 },
          { t: e.type === "Say" ? '"' : "" },
        ];
        break;
      case "Listed":
        headline = e.attrs.listed === "true" ? "A room was listed" : "A room was unlisted";
        parts = [this.roomPart(e.attrs.room), { t: e.attrs.listed === "true" ? " is listed: players can walk in." : " was unlisted: nobody can walk in." }];
        break;
      default: {
        headline = e.type;
        parts = [];
        for (const [k, v] of Object.entries(e.attrs)) {
          parts.push({ t: `${parts.length ? ", " : ""}${k}: ` }, { u: v, max: 200 });
        }
        break;
      }
    }
    return {
      id: e.id,
      type: e.type,
      subscription: s.name,
      headline,
      parts,
      attrs: e.attrs,
      room: info ? { path: info.path, slug: info.slug, owner: info.owner } : null,
      height: e.height,
      tx: e.txHash,
      caller: e.caller,
      url: room !== undefined ? this.url(room) : null,
    };
  }
}
