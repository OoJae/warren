// The rooms the front page digs through: the five the world launched with.
// Each is read live (RoomJSON) where the world is deployed; these are what
// the page shows until then, or where it is not: the rooms as their realms
// (gno/r/nym-warren001/rooms) were deployed, checked by test/chambers.test.ts
// against the scene grammar.

export type Chamber = {
  readonly slug: string;
  readonly title: string;
  /** the blurb's first sentence */
  readonly lead: string;
  readonly path: string;
  readonly owner: string;
  readonly verbs: readonly string[];
  readonly spec: string;
  readonly state: string;
};

const DEPLOYER = "g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s";
const realm = (slug: string): string => `gno.land/r/nym-warren001/rooms/${slug}/v1`;

export const CHAMBERS: readonly Chamber[] = [
  {
    slug: "commons",
    title: "The Commons",
    lead: "A long hall of warm brick and old timber, where every traveller to the Warren first arrives.",
    path: realm("commons"),
    owner: DEPLOYER,
    verbs: ["talk", "choose", "read", "drink", "wish"],
    spec:
      "bg=brick;floor=wood;prop=window@0,0;light=torch@2,0;prop=map@4,0;prop=clock@7,0;light=t2:torch@9,0;prop=w2:window@11,0;" +
      "prop=noticeboard@2,1;prop=warden@3,1;prop=pot:cauldron.bubbling@10,1;light=lantern@3,3;prop=fountain@5,3;prop=statue@6,3;" +
      "light=l2:lantern@8,3;prop=table@2,5;prop=chair@1,5;prop=c3:chair@3,5;prop=tb2:table@9,5;prop=c2:chair@8,5;prop=c4:chair@10,5",
    state: "",
  },
  {
    slug: "tinker",
    title: "The Tinker's Workshop",
    lead: "Pipes knock along the plank walls, and two great gears turn overhead, driven by the steam of a glass furnace.",
    path: realm("tinker"),
    owner: DEPLOYER,
    verbs: ["pull", "assemble", "read"],
    spec:
      "bg=wood;floor=sand;prop=pipe@0,0;prop=gear.turning@2,0;prop=cog:gear.turning@4,0;light=torch@7,0;prop=p2:pipe@9,0;" +
      "prop=window@11,0;prop=clock@3,1;prop=plans:map@7,2;prop=bench:table@8,2;light=lantern@9,2;prop=stool:chair@10,2;" +
      "prop=furnace:cauldron.bubbling@1,3;prop=lever@4,3;prop=wheel:gear@5,3;prop=anvil@6,3;prop=glass:table@5,5;prop=chest@9,5;" +
      "prop=b2:barrel@10,5;prop=crate@0,6;prop=barrel@1,6;prop=key@2,6;prop=c2:crate@11,6",
    state: "",
  },
  {
    slug: "library",
    title: "The Lamplit Library",
    lead: "Shelves climb the brick walls to the rafters, and two night windows show a sky thick with stars.",
    path: realm("library"),
    owner: DEPLOYER,
    verbs: ["go", "read", "answer", "climb"],
    spec:
      "bg=brick;floor=carpet;prop=bookshelf@0,0;prop=s2:bookshelf@2,0;prop=window.night@4,0;prop=w2:window.night@7,0;" +
      "prop=s3:bookshelf@9,0;prop=s4:bookshelf@11,0;prop=s5:bookshelf@0,2;prop=s6:bookshelf@0,3;prop=s7:bookshelf@11,2;" +
      "prop=s8:bookshelf@11,3;prop=lectern:book.open@5,2;light=candle@4,2;light=c2:candle@6,2;prop=rug@5,3;prop=cat@6,3;" +
      "prop=atlas:book@8,4;prop=globe@9,4;light=lantern@1,5;prop=table@2,5;prop=chair@3,5;prop=statue@9,2;prop=plant@11,6",
    state: "",
  },
  {
    slug: "observatory",
    title: "The Observatory",
    lead: "The ladder brings you up through a hatch onto a roof grown soft with moss, open to the night: there is nothing overhead but stars.",
    path: realm("observatory"),
    owner: DEPLOYER,
    verbs: ["dial", "turn", "read"],
    spec:
      "bg=stars;floor=moss;light=lantern@2,2;light=l2:lantern@9,2;prop=crystal@4,1;prop=telescope@6,3;prop=rug@5,4;prop=r2:rug@6,4;" +
      "prop=globe@8,2;prop=orrery:gear.turning@3,3;prop=charts:map@9,4;prop=table@2,5;light=candle@3,5;prop=logbook:book.open@4,5;" +
      "prop=chair@1,5;prop=owl@11,0",
    state: "",
  },
  {
    slug: "portalhall",
    title: "The Portal Hall",
    lead: "A tall hall open to the stars, its walls ringed with portals, some humming with light, some dark.",
    path: realm("portalhall"),
    owner: DEPLOYER,
    verbs: ["go", "read", "touch"],
    spec:
      "bg=stars;floor=tile;light=torch@0,0;prop=p1:portal.active@2,0;prop=p2:portal@4,0;prop=p3:portal@7,0;prop=p4:portal.active@9,0;" +
      "light=t2:torch@11,0;prop=rug@5,1;prop=r2:rug@6,1;prop=crystal.glow@0,2;prop=c2:crystal@11,2;light=lantern@3,2;" +
      "light=l2:lantern@8,2;prop=signpost@5,3;prop=c3:crystal@2,4;prop=c4:crystal.glow@9,4;prop=p5:portal@2,6;" +
      "prop=p6:portal.active@6,5;prop=p7:portal@9,6;prop=statue@0,6;prop=s2:statue@11,6",
    state: "",
  },
];

/** The empty chamber at the bottom of the dig: a cave, nothing in it, nobody's yet. */
export const YOURS_SPEC = "bg=cave;floor=stone";
/** …and lit, once the visitor reaches for it. */
export const YOURS_LIT_SPEC = "bg=cave;floor=stone;light=lantern@5,3";

/** The one try-it the front page offers: the Tinker's lever, with the room's own replies (tinker.gno). */
export const LEVER = {
  room: 1,
  command: "pull lever",
  down: { state: "lever=down;wheel=turning", reply: "You haul the lever down. With a clank the grinding wheel catches the great gears' drive and begins to spin." },
  up: { state: "lever=up;wheel=still", reply: "You heave the lever up. The grinding wheel slips out of gear, slows, and stops." },
} as const;

/** The blurb's first sentence. */
export function lead(blurb: string): string {
  const m = /^(.+?[.!?])(\s|$)/.exec(blurb.trim());
  return m ? m[1] : blurb.trim();
}

/** "The Tinker's Workshop" → ["The Tinker's ", "Workshop"]: the headline sets its last word in italic. */
export function splitTitle(title: string): [string, string] {
  const i = title.trimEnd().lastIndexOf(" ");
  return i < 0 ? ["", title] : [title.slice(0, i + 1), title.slice(i + 1)];
}

/** g1h32vs2x…882s */
export function shortAddr(a: string): string {
  return a.length > 16 ? `${a.slice(0, 9)}…${a.slice(-4)}` : a;
}
