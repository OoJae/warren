// Package forger is a test fixture, never deployed: a stall that sells
// look-alikes of the Star Chart quest's items, a "silver feather" and a
// "brass lens" with the right kinds and names, but minted by the stall. The
// launch rooms' tests buy them here to show that what the library, the
// tinker and the observatory trust is the issuer the world stamps on an
// item, never its name.
package forger

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the account that may dig from the stall (the Onyx dev key).
const Owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Forger's Stall",
		Blurb: "A striped awning over a table of bargains. Everything here looks almost exactly like something else.",
		Scene: "bg=hedge;floor=sand;prop=table@5,3;prop=chest.open@6,3;light=lantern@4,3;prop=crate@9,5",
		Verbs: "buy",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch {
	case ctx.Is("buy", "feather"):
		return kit.Say("The forger winks and hands you a silver feather.").
			Give("feather", "silver feather", "Silver paint on a goose quill.")
	case ctx.Is("buy", "lens"):
		return kit.Say("The forger polishes a brass lens on a sleeve and hands it over.").
			Give("lens", "brass lens", "Window glass in a curtain ring.")
	}
	return kit.Unknown(ctx)
}
