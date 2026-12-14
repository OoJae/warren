// What /builders states, each fact beside its source. Nothing here is
// invented: the numbers were measured in the repo and are quoted from the
// file that reports them, the code is quoted from the file it lives in, and
// test/builders.test.ts checks every quote against that file.

import { type RoomTemplate, type TemplateId, TEMPLATES } from "../../build/templates.ts";
import type { RoomSummary } from "../../world/types.ts";
import { isSlug } from "../../world/validate.ts";

/** A measured figure, with the sentence of the file that reports it. */
export interface Quoted {
  readonly source: string;
  readonly quote: string;
}

/**
 * Each template's sprite (one of the world's own, by name) and its
 * handler's gas a command: the templates README's table ("The templates"),
 * "measured for the handler call alone, on the most expensive common path".
 * Scenery registers with no handler (web/src/build/templates.ts), so no code
 * of its runs.
 */
export const TEMPLATE_FACTS: Readonly<Record<TemplateId, { readonly sprite: string; readonly readme: string | null; readonly gas: string | null }>> = {
  door: { sprite: "door.closed", readme: "Door", gas: "0.6M" },
  container: { sprite: "chest.closed", readme: "Container", gas: "0.8M" },
  dialogue: { sprite: "warden.awake", readme: "Dialogue", gas: "1.0–1.2M" },
  riddle: { sprite: "book.open", readme: "Riddle", gas: "0.9M" },
  itemgate: { sprite: "signpost", readme: "ItemGate", gas: "0.1M" },
  lock: { sprite: "noticeboard", readme: "Lock", gas: "0.7M" },
  scenery: { sprite: "fountain", readme: null, gas: null },
};

/** gno/p/nym-warren001/templates/v1/README.md, where the gas a command was measured. */
export const TEMPLATES_README = "gno/p/nym-warren001/templates/v1/README.md";

/** Lines of Gno in a template's room, as the Workshop writes it. */
export function linesOf(t: RoomTemplate): number {
  return t.source(t.name).trimEnd().split("\n").length;
}

/** The shortest and the longest template, in lines. */
export function lineRange(ts: readonly RoomTemplate[] = TEMPLATES): readonly [number, number] {
  const n = ts.map(linesOf);
  return [Math.min(...n), Math.max(...n)];
}

/** The lines of `source` from the first that starts with `marker` to the end; "" when none does. */
export function fromLine(source: string, marker: string): string {
  const lines = source.split("\n");
  const i = lines.findIndex((l) => l.startsWith(marker));
  return i < 0 ? "" : lines.slice(i).join("\n").trimEnd();
}

const container = TEMPLATES.find((t) => t.id === "container");

/** The Workshop's Container template (web/src/build/templates.ts), from its chest to the end: cut from the source, not retyped. */
export const TEMPLATE_EXCERPT = container ? fromLine(container.source(container.name), "// chest is built") : "";
export const TEMPLATE_EXCERPT_PATH = "web/src/build/templates.ts";

/** Dig, as the world declares it: gno/r/nym-warren001/world/v1/build.gno (tools/launch.sh digs the launch layout with it). */
export const DIG_EXCERPT = `// Dig opens an exit dir from room from to room to, and, when back is not
// empty, an exit back from to to from. from and to are paths or
// slugs. The caller must own from, or from must be open and the caller own
// to: anyone may open a way from an open room to a room of their own, one
// per builder (counted by who dug it). A back exit is a change to to, so
// it needs the caller to own to. Master only.
func Dig(cur realm, from, dir, to, back string) {`;
export const DIG_EXCERPT_PATH = "gno/r/nym-warren001/world/v1/build.gno";

/** A kittest session for the README's Lantern Room: README.md, "Build a room", step 4. */
export const KITTEST_EXCERPT = `alice> pull lantern
  The lantern swings; the chest creaks open.
  A lantern spark drops into your hand.
bob> look
  » alice pulls the lantern. The chest creaks open.
  alice solved The Lantern Room.`;
export const KITTEST_EXCERPT_PATH = "README.md";

/** The costs the page states, as measured; each value appears in its quote. */
export const MEASURED = {
  deploy: {
    gas: "28.0M",
    stored: "13,475 B",
    deposit: "1.35 GNOT",
    source: "README.md",
    quote: "Measured: a room with code cost 28.0M gas and 13,475 B (1.35 GNOT of deposit)",
  },
  scenery: {
    gas: "26.5M to 27.5M",
    stored: "11.3 to 11.5 KB",
    source: "README.md",
    quote: "a scenery room cost 26.5M to 27.5M gas and 11.3 to 11.5 KB",
  },
  template: {
    gas: "28.0M to 32.5M",
    stored: "about 14,300 bytes",
    cellar: "14,335 bytes",
    deposit: "1,433,500 ugnot",
    source: "tools/sandbox/README.md",
    quote: "deploying a template room 28.0M to 32.5M gas and about 14,300 bytes (the cellar: 14,335 bytes, a 1,433,500 ugnot deposit)",
  },
  portal: {
    first: "14.7M",
    sixth: "18.2M",
    stored: "about 4.1 KB",
    deposit: "0.41 GNOT",
    source: "README.md",
    quote: "A portal measured 14.7M gas (the hall's first) to 18.2M (its sixth) and about 4.1 KB (0.41 GNOT)",
  },
  total: {
    rooms: "1.68 to 2.02 GNOT",
    all: "about 2.5 GNOT",
    source: "README.md",
    quote: "The launch rooms locked 1.68 to 2.02 GNOT each in the rehearsal, and a portal about 0.41 GNOT, so a builder needs about 2.5 GNOT in all. A refused transaction still pays its fee.",
  },
  prices: {
    gas: "1 ugnot per 1,000 gas",
    byte: "100 ugnot per byte stored",
    source: "README.md",
    quote: "Prices: 1 ugnot per 1,000 gas and 100 ugnot per byte stored.",
  },
} as const satisfies Record<string, Quoted & Record<string, string>>;

/** One thing a room's code cannot do, what stops it, and the tests that prove it (README.md, "The authority model"). */
export interface Guarantee {
  readonly cannot: string;
  readonly because: string;
  readonly tests: readonly string[];
}

/** The authority model's filetests live here. */
export const ATTACKS_DIR = "gno/r/nym-warren001/attacks/suite/v1/filetests";

export const FOR_VISITORS: readonly Guarantee[] = [
  {
    cannot: "It cannot move you through an exit it does not have.",
    because: "The world checks every move against its own list of the room's exits, not against what it handed the room.",
    tests: ["attack_teleport_filetest.gno"],
  },
  {
    cannot: "It cannot burn an item you did not name, or forge one.",
    because: "It may take only the items the world matched from your own command.",
    tests: ["attack_steal_filetest.gno"],
  },
  {
    cannot: "It cannot speak as you, or as the world.",
    because: "The world turns line breaks into spaces and drops control characters, and marks the room's own words with ».",
    tests: ["attack_echo_filetest.gno", "attack_inject_filetest.gno"],
  },
];

export const FOR_BUILDERS: readonly Guarantee[] = [
  {
    cannot: "No other realm can mint items in your room's name.",
    because: "The world stamps every item with the path of the realm that minted it.",
    tests: ["attack_impostor_filetest.gno"],
  },
  {
    cannot: "No other room can borrow your handler.",
    because: "kit.Check refuses any caller that is not a Warren world, and any context meant for another room.",
    tests: ["attack_deputy_filetest.gno"],
  },
  {
    cannot: "Nobody else can claim your room, or its tips.",
    because: "The owner is the account that signed the registration, and only the owner's ClaimTips pays out the jar.",
    tests: ["attack_framed_filetest.gno", "attack_claim_filetest.gno"],
  },
];

/** The most rooms the gallery shows. */
export const GALLERY_MAX = 12;

/**
 * The rooms the gallery shows: listed ones only, most visited first (the
 * directory's order among equals), at most `max`. The world's own room, the
 * Threshold, is left out: its path is the world's, not a realm someone
 * deployed (README.md: "the Threshold (built into the world)"). A slug
 * that is not one is left out too, so every link is /room/<slug> for a
 * value that passes isRoomRef (isSlug is the stricter half of it).
 */
export function galleryRooms(rooms: readonly RoomSummary[], worldPath: string, max = GALLERY_MAX): RoomSummary[] {
  return rooms
    .filter((r) => r.listed && r.path !== worldPath && isSlug(r.slug))
    .sort((a, b) => b.visits - a.visits)
    .slice(0, max);
}
