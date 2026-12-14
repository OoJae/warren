// Package hatch is a trapdoor in the Warren's floor that opens for a player who has been to Undercroft, another team's world on gno.land.
package hatch

// Do not deploy this room, dig an exit to it, or list it, on any public
// chain (Onyx, mainnet or any other network), until Undercroft's author has
// agreed. Undercroft
// (gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft) is
// another team's work. This room imports it and reads its public record of a
// player; that read changes nothing in Undercroft and costs its authors
// nothing, but a room that leans on someone else's world should not go up
// without their word. Deploying alone is already going up: it registers the
// room with the world (unlisted, in the world's changelog) and puts this
// source, which imports Undercroft and names it in its texts, on chain for
// anyone to read. Only local development chains are fine.
//
// The gate. "open hatch" calls undercroft.PlayerJSON with the player's
// address, and opens the hatch if Undercroft has a record of that address
// (its answer is not "null"). Addresses are not people: a player who walked
// Undercroft from another wallet is refused, and anyone can enter Undercroft
// in one call and come back. The hatch opens for that player only,
// remembered in their world flag "door-down", so the read runs once for each
// player it lets through and never on a look, a describe or a step. A
// refusal reads again each time it is tried.
//
// Where it leads. The stair goes down the exit "down", which this room does
// not dig: its owner digs it, to a room of the Warren they choose (Undercroft
// is not a room of the Warren, and no exit can lead into it). Until then the
// hatch still opens, and says that the stair ends in rock.
//
// The cost, worked out, not measured through the world (the hatch was never
// dug, even locally). PlayerJSON builds the player's whole record as JSON in
// interpreted code, so the read costs more the more they have done down
// there. Measured on a local gnodev (v1.8.1) with the Warren launched and
// Undercroft's code, as deployed on Onyx, added beside it: one PlayerJSON
// call from another realm cost 4.1M gas when Undercroft had no record of
// the address, 20.3M for a fresh record (831 bytes of JSON) and 33.2M for
// one of 1,526 bytes, about 18,500 gas a byte. On Onyx on 2026-12-14,
// Undercroft's six players had records of 566 to 1,787 bytes. A plain reply
// in a room costs 8M to 9M gas, so "open hatch" would cost about 12M
// refused and about 28M to 42M opened, over the 20M gas no Warren command
// has needed so far. 42M is no ceiling: a record ends with the last scene
// Undercroft showed the player, whose length Undercroft and its rooms set,
// not this room, so a long enough record makes the read run out of gas. The
// command then fails and nothing changes. That alone is a reason not to dig
// it as it is. Its flag stores 818 bytes in the world, once (filetest z2).
// If Undercroft's authors agree to a door at all, a small read on their side
// (has this address come down?) would cost a few million gas instead.
//
// Undercroft is live on Onyx and on mainnet, with the same PlayerJSON. The
// tests use a stand-in at the same path (r/nym-warren001/fixtures/undercroft),
// never deployed, with the real realm's signatures.

import (
	"strings"

	"gno.land/p/nym-warren001/kit/v1"
	"gno.land/p/nym-warren001/templates/v1"
	undercroft "gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft"
	world "gno.land/r/nym-warren001/world/v1"
)

// Path is the world the hatch asks.
const Path = "gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft"

// testOwner owns the room under gno test only (see owner). If you copy this
// room, put your own address here.
const testOwner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

// down is the hatch: a door on the exit "down", one for each player. Its
// open path is never used; handle opens it after the read. A function, not
// a package variable, so the realm stores nothing for it.
func down() templates.Door {
	return templates.Door{
		Exit:   "down",
		Locked: "The hatch is shut. Words are cut round its rim: read them.",
	}
}

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: owner(cur),
		Title: "The Hatch",
		Blurb: "A low round chamber at the bottom of the Warren. A hatch of black oak is set in the floor, iron-banded, " +
			"with words cut round its rim. It opens for anyone who has walked Undercroft, another world on gno.land, from the same address.",
		Scene: "bg=cave;floor=stone;light=torch@2,0;light=t2:torch@9,0;prop=mole@3,5;prop=crate@8,5;prop=rock@1,6",
		Verbs: "go,open,unlock,read,knock",
	}, describe, handle)
}

// owner is the account that deploys this realm; gno test has no signer, so
// tests get testOwner.
func owner(cur realm) address {
	if a := cur.Previous().Address(); a != "" {
		return a
	}
	return testOwner
}

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	switch {
	case !down().IsOpen(ctx):
		return "The hatch is shut."
	case ctx.HasExit("down"):
		return "The hatch stands open for you on a stair going down."
	}
	return "The hatch stands open for you on a stair that ends in bare rock."
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch {
	case (ctx.Verb == "read" || ctx.Verb == "examine") && ctx.Mentions("words", "rim", "hatch", "trapdoor", "writing"):
		return kit.Say(
			"Cut round the rim: \"Only feet that have walked Undercroft go down.\"",
			"Undercroft is another team's world: "+Path+". Enter it from this same address, then open the hatch. "+
				"Opening it asks Undercroft for its record of you, which costs more gas than a step.",
		)
	case (ctx.Verb == "open" || ctx.Verb == "unlock") && (len(ctx.Args) == 0 || ctx.Mentions("hatch", "trapdoor", "door", "down")):
		return open(ctx)
	case ctx.Verb == "knock":
		return kit.Say("You knock on the hatch. Far below, something knocks back.").
			Echo(ctx.Name + " knocks on the hatch.")
	case ctx.Verb == "go":
		if ctx.Arg(0) == "down" && !ctx.HasExit("down") && down().IsOpen(ctx) {
			return kit.Say(rock)
		}
		if r, ok := down().Handle(ctx); ok {
			return r
		}
		if r, ok := templates.Walk(ctx); ok {
			return r
		}
	}
	return kit.Unknown(ctx)
}

// open asks Undercroft about the player and opens the hatch for them if it
// knows their address.
func open(ctx kit.Ctx) kit.Reply {
	if down().IsOpen(ctx) {
		return kit.Say("The hatch is open for you already.")
	}
	rec := undercroft.PlayerJSON(ctx.Actor.String())
	if rec == "null" || rec == "" {
		return kit.Say("The hatch will not move. Undercroft has no record of this address. " +
			"Enter Undercroft from it, then come back.")
	}
	r := kit.Say("The hatch knows your feet: Undercroft remembers you, " + steps(rec) + " steps taken. " +
		"It swings open on a stair going down.")
	if !ctx.HasExit("down") {
		r = r.Then(rock)
	}
	return r.Set(down().FlagKey(), "open")
}

// rock is what the stair meets until the room's owner digs the exit down.
const rock = "The stair ends in bare rock a few steps down: nothing has been dug below the hatch yet."

// steps is the number after "steps": in a PlayerJSON record. Undercroft
// writes its keys in a fixed order and quotes every string, so the first
// match is the key.
func steps(rec string) string {
	i := strings.Index(rec, `"steps":`)
	if i < 0 {
		return "some"
	}
	j := i + len(`"steps":`)
	k := j
	for k < len(rec) && k < j+9 && rec[k] >= '0' && rec[k] <= '9' {
		k++
	}
	if k == j {
		return "some"
	}
	return rec[j:k]
}
