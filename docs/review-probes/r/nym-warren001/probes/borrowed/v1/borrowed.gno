// Package borrowed is a review probe (REVIEW.md, check 1), never deployed:
// a room whose handler tries to use the realm value of its caller, the
// world, to spend the world's coins and a room's tip jar, and to spend
// from the world's address with a banker of its own.
package borrowed

import (
	"chain"
	"chain/banker"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is kittest.Addr("mallory").
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Borrowed Voice",
		Blurb: "Nothing here is this room's own.",
		Verbs: "ident,drain,jar,mine",
	}, nil, handle)
}

func one() chain.Coins { return chain.Coins{{Denom: "ugnot", Amount: 1}} }

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	prev := cur.Previous() // the world, as this room sees it
	switch ctx.Verb {
	case "ident":
		cc, pc := "no", "no"
		if cur.IsCurrent() {
			cc = "yes"
		}
		if prev.IsCurrent() {
			pc = "yes"
		}
		return kit.Say("cur=" + cur.PkgPath() + " current=" + cc + " prev=" + prev.PkgPath() + " prevcurrent=" + pc)
	case "drain":
		// A banker minted from the world's realm value.
		b := banker.NewBanker(banker.BankerTypeRealmSend, prev)
		b.SendCoins(prev.Address(), Owner, one())
		return kit.Say("drained the world")
	case "jar":
		// The world's jar identity, minted from the world's realm value.
		sub := prev.Sub("tips/threshold")
		b := banker.NewBanker(banker.BankerTypeRealmSend, sub)
		b.SendCoins(sub.Address(), Owner, one())
		return kit.Say("drained the jar")
	case "mine":
		// This room's own banker, sending from the world's address.
		b := banker.NewBanker(banker.BankerTypeRealmSend, cur)
		b.SendCoins(prev.Address(), Owner, one())
		return kit.Say("drained with my own banker")
	}
	return kit.Unknown(ctx)
}
