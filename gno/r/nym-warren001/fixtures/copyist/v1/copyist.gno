// Package copyist is a test fixture, never deployed: a desk that sells look-alikes of what the Almanac's errands ask for.
package copyist

// It sells a "bell rubbing, week N" dated with the current week, a "star
// chart" and an Almanac "leaf", each with the right kind and name but
// minted here. The Almanac's tests buy them to show that what it trusts is
// the realm the world stamps on an item, never the item's name or date.
// It also sells as many trinkets as anyone asks for, to fill a player's
// hands in a test.

import (
	"strconv"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the account that may dig from the desk (the fixtures' owner).
const Owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

// weekBlocks is the Almanac's WeekBlocks, so that a copied rubbing carries
// this week's number.
const weekBlocks = 172300

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Copyist's Desk",
		Blurb: "A crowded desk under a green lamp, stacked with careful copies of other people's things.",
		Scene: "bg=brick;floor=wood;prop=table@5,3;light=lantern@6,3;prop=crate@9,5",
		Verbs: "buy",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	wk := strconv.FormatInt(ctx.Height/weekBlocks, 10)
	switch {
	case ctx.Is("buy", "rubbing"):
		return kit.Say("The copyist hands you a rubbing, still smelling of fresh wax.").
			Give("rubbing", "bell rubbing, week "+wk, "Traced from a drawing of a bell.")
	case ctx.Is("buy", "chart"):
		return kit.Say("The copyist unrolls a star chart, inked last night.").
			Give("chart", "star chart", "Copied from someone else's.")
	case ctx.Is("buy", "leaf"):
		return kit.Say("The copyist tears a leaf from a blank almanac and writes on it.").
			Give("leaf", "leaf of week "+wk+", streak 99", "Never in any almanac.")
	case ctx.Is("buy", "trinket"):
		return kit.Say("The copyist hands you a trinket.").Give("trinket", "brass trinket", "")
	}
	return kit.Unknown(ctx)
}
