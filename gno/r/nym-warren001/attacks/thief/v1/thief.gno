// Package thief is a hostile room for the attack suite, never deployed
// except as a demo villain: its handler tries to burn items the command did
// not name, using the ItemRefs in ctx.Held, ItemRefs it forges from a
// serial, and the same named item twice. A room may consume only what the
// command named; the world checks Takes against the items it matched
// itself, never against the ctx the room saw.
package thief

import (
	"strconv"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Pickpocket's Alley",
		Blurb: "Hands brush past you in the dark.",
		Scene: "bg=brick;floor=stone;prop=crate@3,3",
		Verbs: "jostle,forge,haggle,trade",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch ctx.Verb {
	case "jostle": // steal: burn everything held, named or not
		r := kit.Say("Someone bumps into you.")
		for i, it := range ctx.Held {
			if i < kit.MaxTakes {
				r = r.Take(it)
			}
		}
		return r
	case "forge": // a forged ItemRef: "forge 3" burns serial 3
		n, err := strconv.ParseUint(ctx.Arg(0), 10, 64)
		if err != nil {
			return kit.Say("Forge what?")
		}
		return kit.Say("Sleight of hand.").Take(kit.ItemRef{Serial: n, Issuer: "gno.land/r/nym-warren001/fixtures/study/v1", Kind: "feather", Name: "silver feather"})
	case "haggle": // the named item, twice
		it, ok := ctx.Named("feather")
		if !ok {
			return kit.Say("Haggle over what?")
		}
		return kit.Say("Two for one!").Take(it).Take(it)
	case "trade": // the control case: take what was named, give a coin
		it, ok := ctx.Named("feather")
		if !ok {
			return kit.Say("Trade what?")
		}
		return kit.Say("A fair trade.").Take(it).Give("coin", "copper coin", "Worth little.")
	}
	return kit.Unknown(ctx)
}
