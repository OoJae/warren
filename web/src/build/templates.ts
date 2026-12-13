// Rooms to start from (docs/design-web.md §1.3): one per template of
// gno.land/p/nym-warren001/templates/v1, plus scenery. Each is a whole room
// of 15 to 40 lines that registers from init, builds its template in a
// function (templates README: a package variable is stored at your deposit
// and read back on every command), starts its handler with kit.Check and
// ends it with kit.Unknown. The Workshop's lint passes every one of them
// clean (test/workshop.test.ts), and the e2e suite deploys one.

export type TemplateId = "door" | "container" | "dialogue" | "riddle" | "itemgate" | "lock" | "scenery";

export interface RoomTemplate {
  readonly id: TemplateId;
  readonly label: string;
  /** the package (and path) name it suggests */
  readonly name: string;
  /** one line on what it is */
  readonly about: string;
  /** what a player types there */
  readonly play: string;
  readonly scene: string;
  /** the room's source for package `pkg` */
  readonly source: (pkg: string) => string;
}

const IMPORTS = `import (
	"gno.land/p/nym-warren001/kit/v1"
	"gno.land/p/nym-warren001/templates/v1"
	world "gno.land/r/nym-warren001/world/v1"
)`;

function register(title: string, blurb: string, scene: string, verbs: string, handler = "handle"): string {
	return `func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: cur.Previous().Address(), // you: the account that signs the addpkg
		Title: ${JSON.stringify(title)},
		Blurb: ${JSON.stringify(blurb)},
		Scene: ${JSON.stringify(scene)},${verbs === "" ? "" : `\n\t\tVerbs: ${JSON.stringify(verbs)},`}
	}, nil, ${handler})
}`;
}

const door: RoomTemplate = {
  id: "door",
  label: "Door",
  name: "cellar",
  about: "A door that wants a key, and the key hidden in the room. Dig a north exit from the room and the door guards it.",
  play: "lift rug, unlock door, go north",
  scene: "bg=stone;floor=wood;prop=door@4,0;prop=rug@5,4;light=lantern@8,2;prop=barrel@10,5",
  source: (pkg) => `// Package ${pkg} is a Warren room: a locked door, and its key under the rug.
package ${pkg}

${IMPORTS}

${register("The Cellar Door", "A heavy door is set in the far wall. A rug lies crooked on the floor.", door.scene, "go,unlock,open,lift")}

// door guards the way north until a player unlocks it with a key minted here.
func door(room string) templates.Door {
	return templates.Door{Exit: "north", Prop: "door", Key: "key", Issuer: room, Locked: "The door is locked. Something glints under the rug."}
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Is("lift", "rug") && !ctx.HasFlag("found") {
		return kit.Say("Under the rug lies an iron key.").Give("key", "iron key", "Cold and heavy.").Set("found", "1")
	}
	if r, ok := door(ctx.Room).Handle(ctx); ok { // gates before Walk
		return r
	}
	if r, ok := templates.Walk(ctx); ok {
		return r
	}
	return kit.Unknown(ctx)
}
`,
};

const container: RoomTemplate = {
  id: "container",
  label: "Container",
  name: "vault",
  about: "A chest each player loots once: the first opening hands over its contents, and it stays full for everyone else.",
  play: "open chest, take coin from chest",
  scene: "bg=brick;floor=stone;prop=chest@5,3;light=torch@2,2;light=t2:torch@9,2;prop=crate@10,5",
  source: (pkg) => `// Package ${pkg} is a Warren room: a chest that every player may loot once.
package ${pkg}

${IMPORTS}

${register("The Old Vault", "Torches flicker on brick. An iron-bound chest waits in the middle of the floor.", container.scene, "open,search")}

// chest is built by a function, not kept in a variable: code costs no storage.
func chest() templates.Container {
	return templates.Container{
		Prop:     "chest",
		Contents: []kit.Grant{{Kind: "coin", Name: "copper coin", Note: "Green with age."}},
		Empty:    "Only dust, and a smell of old pennies.",
	}
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if r, ok := chest().Handle(ctx); ok {
		return r
	}
	return kit.Unknown(ctx)
}
`,
};

const dialogue: RoomTemplate = {
  id: "dialogue",
  label: "Dialogue",
  name: "lodge",
  about: "A character to talk to: a tree of lines and choices, one of which hands over a gift.",
  play: "talk to keeper, choose 1",
  scene: "bg=wood;floor=carpet;prop=keeper:warden@6,3;prop=table@3,4;light=candle@3,3;prop=bookshelf@9,0",
  source: (pkg) => `// Package ${pkg} is a Warren room: a keeper to talk to.
package ${pkg}

${IMPORTS}

${register("The Keeper's Lodge", "A small warm room of timber. The keeper sits by the candle, waiting for company.", dialogue.scene, "talk,choose")}

func keeper() templates.Dialogue {
	return templates.Dialogue{NPC: "the keeper", Nodes: []templates.Node{
		{ID: "hello", Text: \`The keeper looks up. "Lost, traveller?"\`, Options: []templates.Option{
			{Key: "1", Text: "What is this place?", Next: "place"},
			{Key: "2", Text: "May I have a candle?", Next: "hello", Grant: kit.Grant{Kind: "light", Name: "stub of candle"}},
			{Key: "3", Text: "Goodbye."},
		}},
		{ID: "place", Text: \`"A room someone built. Every room here is."\`},
	}}
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if r, ok := keeper().Handle(ctx); ok {
		return r
	}
	return kit.Unknown(ctx)
}
`,
};

const riddle: RoomTemplate = {
  id: "riddle",
  label: "Riddle",
  name: "study",
  about: "A riddle in a book. The first right answer earns an item and solves the room, once per player.",
  play: "read book, answer piano",
  scene: "bg=brick;floor=carpet;prop=book.open@5,2;light=candle@4,2;prop=bookshelf@0,0;prop=s2:bookshelf@11,0;prop=cat@7,4",
  source: (pkg) => `// Package ${pkg} is a Warren room: a riddle in an open book.
package ${pkg}

${IMPORTS}

${register("The Quiet Study", "Shelves to the ceiling, a cat asleep on the rug, and a book left open on its stand.", riddle.scene, "read,answer")}

func book() templates.Riddle {
	return templates.Riddle{
		Prop:     "book",
		Noun:     "riddle",
		Question: \`The book reads: "I have keys but open no locks. What am I?" (answer <word>)\`,
		Answers:  []string{"piano", "a piano", "keyboard"},
		Reward:   kit.Grant{Kind: "feather", Name: "grey feather", Note: "Light as breath."},
		Right:    "The pages flutter, and a grey feather drifts out.",
		Solves:   true,
	}
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if r, ok := book().Handle(ctx); ok {
		return r
	}
	return kit.Unknown(ctx)
}
`,
};

const itemgate: RoomTemplate = {
  id: "itemgate",
  label: "Item gate",
  name: "stair",
  about: "A way up that only holders of another room's item may take: here, a lens ground at the tinker's. Dig an up exit and the gate guards it.",
  play: "go up (with a lens from the tinker's)",
  scene: "bg=cave;floor=stone;prop=rock@2,4;prop=mushroom@9,5;prop=wisp@6,2;prop=signpost@4,3",
  source: (pkg) => `// Package ${pkg} is a Warren room: a dark stair, for lens bearers only.
package ${pkg}

${IMPORTS}

// tinker mints the lenses this stair asks for. The world stamps every item
// with the room that minted it, so a lens from anywhere else will not do.
const tinker = "gno.land/r/nym-warren001/rooms/tinker/v1"

${register("The Dark Stair", "Steps climb into the dark. A signpost reads: bring a lens.", itemgate.scene, "go")}

func stair() templates.ItemGate {
	return templates.ItemGate{Exit: "up", Issuer: tinker, Kind: "lens", Refuse: "Too dark to climb. A lens from the tinker's would show the steps."}
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if r, ok := stair().Handle(ctx); ok { // gates before Walk
		return r
	}
	if r, ok := templates.Walk(ctx); ok {
		return r
	}
	return kit.Unknown(ctx)
}
`,
};

const lock: RoomTemplate = {
  id: "lock",
  label: "Per-player lock",
  name: "safe",
  about: "A combination lock whose code is different for every player; a note in the room shows each reader their own.",
  play: "read note, dial <code> on safe",
  scene: "bg=stone;floor=tile;prop=safe:chest@6,3;prop=note:noticeboard@2,2;light=lantern@9,2;prop=clock@11,3",
  source: (pkg) => `// Package ${pkg} is a Warren room: a safe with a code of your own.
package ${pkg}

${IMPORTS}

${register("The Counting House", "A squat safe with a brass dial. A note is pinned to the board beside it.", lock.scene, "dial,enter,read")}

func dial() templates.Lock {
	return templates.Lock{
		Name:   "brass dial",
		Noun:   "safe",
		Digits: 4,
		Reward: kit.Grant{Kind: "gem", Name: "small ruby", Note: "It glows faintly."},
		Solves: true,
	}
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Is("read", "note") {
		return kit.Say("The note says " + templates.Code(ctx.Room, ctx.Actor, 4) + ". The ink shifts for every reader.")
	}
	if r, ok := dial().Handle(ctx); ok {
		return r
	}
	return kit.Unknown(ctx)
}
`,
};

const scenery: RoomTemplate = {
  id: "scenery",
  label: "Scenery",
  name: "garden",
  about: "No code at all: a place to be. The world lists a room with no handler as soon as it registers.",
  play: "look",
  scene: "bg=hedge;floor=moss;prop=fountain@5,3;prop=plant@2,2;prop=p2:plant@9,2;prop=frog@7,5;prop=wisp@3,5",
  source: (pkg) => `// Package ${pkg} is a Warren room: scenery only, so the world lists it at once.
package ${pkg}

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: cur.Previous().Address(), // you: the account that signs the addpkg
		Title: "The Quiet Garden",
		Blurb: "Moss between the stones, a fountain that murmurs, and a frog that has seen it all.",
		Scene: ${JSON.stringify(scenery.scene)},
	}, nil, nil)
}
`,
};

export const TEMPLATES: readonly RoomTemplate[] = [door, container, dialogue, riddle, itemgate, lock, scenery];
/** The Workshop's first template. */
export const FIRST_TEMPLATE: RoomTemplate = door;

export function templateById(id: string): RoomTemplate | null {
  return TEMPLATES.find((t) => t.id === id) ?? null;
}
