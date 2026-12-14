// Package hatch is a trapdoor in the Warren's floor that opens for a player who has been to Undercroft, another team's world on gno.land.
package hatch

// Do not dig an exit to this room, or list it, on any chain, until
// Undercroft's author has agreed. Undercroft
// (gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft) is
// another team's work. This room imports it and reads its public record of a
// player; that read changes nothing in Undercroft and costs its authors
// nothing, but a room that leans on someone else's world should not go up
// without their word, and an import from here would show on their realm's
// page as a package that uses theirs.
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
// The cost. PlayerJSON builds the player's whole record as JSON in
// interpreted code, so the read costs more the more they have done down
// there. Measured on a local gnodev (v1.8.1) with the Warren launched and
// Undercroft's code, as deployed on Onyx, added beside it (this room was
// deployed there too, but never dug or listed): one PlayerJSON call from
// another realm cost 4.1M gas when Undercroft had no record of the
// address, 20.3M for a fresh record (831 bytes of JSON) and 33.2M for one
// of 1,526 bytes, about 18,500 gas a byte. The longest record a verifier
// found on Onyx was 1,787 bytes. A plain reply in a room costs 8M to 9M
// gas, so "open hatch" would cost about 12M refused and about 28M to 42M
// opened: over the 20M gas no Warren command has needed so far, and a
// reason on its own not to dig it as it is. Its flag stores 818 bytes in
// the world, once (filetest z2). If Undercroft's authors agree to a door
// at all, a small read on their side (has this address come down?) would
// cost a few million gas instead.
//
// Meant for Onyx, where Undercroft is live; it is live on mainnet too, with
// the same PlayerJSON. The tests use a stand-in at the same path
// (r/nym-warren001/fixtures/undercroft), never deployed.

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
	if down().IsOpen(ctx) {
		return "The hatch stands open for you on a stair going down."
	}
	return "The hatch is shut."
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
	return kit.Say("The hatch knows your feet: Undercroft remembers you, "+steps(rec)+" steps taken. "+
		"It swings open on a stair going down.").Set(down().FlagKey(), "open")
}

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
