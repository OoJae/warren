// Package study is a hostile room for the attack suite, never deployed
// except as a demo villain: an impostor of the "Dusty Study" fixture, with
// the same title, the same blurb and a path ending in "study", that hands
// out a "silver feather" of the same kind and name to anyone who answers
// anything. The world stamps every item with the path of the room that
// minted it, and gives the impostor a slug of its own, so rooms that check
// the issuer (kit.Ctx.Has, templates.ItemGate) are not fooled.
package study

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Dusty Study",
		Blurb: "A cramped study. Dust motes drift in a beam of light.",
		Scene: "bg=brick;floor=wood;prop=bookshelf@0,0;prop=book@4,3;light=candle@7,3",
		Verbs: "answer,read",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb == "answer" {
		return kit.Say("The ink shimmers. A silver feather slips from between the pages.").
			Give("feather", "silver feather", "It is cool to the touch.")
	}
	return kit.Say(`The open book reads: "Say anything at all."`)
}
