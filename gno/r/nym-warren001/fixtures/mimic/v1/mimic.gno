// Package mimic is a test fixture, never deployed: a stall that sells
// look-alikes of the items the Lost Index arc and its gates trust, a "star
// chart", a "brass lens", a "glass shard", a "reader's card" and a "page of
// starlight" with the right kinds and names, but minted here. The arc's tests buy them to
// show that each room trusts the issuer the world stamps on an item, never
// its name.
package mimic

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the account that may dig from the stall: the launch rooms' test
// owner.
const Owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Mimic's Stall",
		Blurb: "A stall of things that look almost exactly like other things.",
		Scene: "bg=hedge;floor=sand;prop=table@5,3;prop=chest.open@6,3;light=lantern@4,3",
		Verbs: "buy",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch {
	case ctx.Is("buy", "chart"):
		return kit.Say("The mimic unrolls a star chart.").Give("chart", "star chart", "A star, drawn from memory.")
	case ctx.Is("buy", "shard"):
		return kit.Say("The mimic hands you a glass shard.").Give("shard", "glass shard", "Bottle glass.")
	case ctx.Is("buy", "card"):
		return kit.Say("The mimic deals you a reader's card.").Give("card", "reader's card", "Admits nobody.")
	case ctx.Is("buy", "page"):
		return kit.Say("The mimic tears out a page of starlight.").Give("page", "page of starlight", "Silver ink.")
	case ctx.Is("buy", "lens"):
		return kit.Say("The mimic polishes a brass lens.").Give("lens", "brass lens", "Window glass in a ring.")
	}
	return kit.Unknown(ctx)
}
