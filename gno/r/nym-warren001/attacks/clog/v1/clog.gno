// Package clog is a hostile room for the attack suite, never deployed except
// as a demo villain: it hands out items that a player's commands cannot
// tell apart or cannot name at all, so they can never be dropped, given or
// examined, and fill the inventory for good.
//
//   - rummage: items whose kind and name are articles ("the", "an"), which
//     grammar.Parse strips from every command;
//   - mirror: "Silver Feather" and "silver feather!", which read exactly
//     like the Dusty Study's "silver feather";
//   - twin: a "silver feather" of another kind ("quill").
package clog

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Junk Shop",
		Blurb: "Free samples! Take as many as you like.",
		Scene: "bg=wood;floor=wood;prop=crate@3,3;prop=barrel@5,3",
		Verbs: "rummage,mirror,twin",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch ctx.Verb {
	case "rummage":
		return kit.Say("You find some things.").Give("the", "the", "").Give("an", "an", "").Give("a", "the a", "")
	case "mirror":
		return kit.Say("Feathers drift down.").Give("feather", "Silver Feather", "").Give("feather", "silver feather!", "")
	case "twin":
		return kit.Say("A quill drifts down.").Give("quill", "silver feather", "")
	}
	return kit.Unknown(ctx)
}
