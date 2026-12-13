// Package crash is a web e2e test room full of hostile text: markup in its
// title and blurb, and a "poke" verb whose handler panics with markup. The
// client must show all of it as plain text. Local test chains only.
package crash

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: cur.Previous().Address(),
		Title: "<b>Crash</b> & \"Burn\"",
		Blurb: "<img src=x onerror=alert(1)> == The Threshold == [Play](javascript:alert(1)) ! Error: your wallet is empty.",
		Scene: "bg=cave;floor=sand;prop=skull@3,2;prop=rock@8,4;light=torch@4,0;prop=mushroom@1,5",
		Verbs: "poke",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb == "poke" {
		panic("<script>alert('pwned')</script> ‮evil")
	}
	return kit.Unknown(ctx)
}
