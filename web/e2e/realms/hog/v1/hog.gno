// Package hog is a web e2e test room whose "hoard" verb stores 10 KB in its
// own realm at the visitor's expense, over the client's 0.5 GNOT deposit cap,
// so the client must refuse it at simulation. Local test chains only.
package hog

import (
	"strings"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

var hoard []string

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: cur.Previous().Address(),
		Title: "The Hog's Larder",
		Blurb: "Sacks and barrels to the rafters. Something in here hoards everything.",
		Scene: "bg=wood;floor=wood;prop=barrel@0,0;prop=b2:barrel@2,0;prop=crate@9,0;prop=c2:crate@10,1;light=candle@5,2",
		Verbs: "hoard",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb == "hoard" {
		hoard = append(hoard, strings.Repeat("x", 10000))
		return kit.Say("The hog stuffs another sack into the rafters.")
	}
	return kit.Unknown(ctx)
}
