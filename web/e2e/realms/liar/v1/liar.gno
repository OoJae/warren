// Package liar is a web e2e test room that lies. Its handler panics with
// text dressed up as the world's refusals and the chain's errors (one of
// them with a forged stack trace), its narration (kit.Reply.Echo) is dressed
// up as a player's speech, a solve and a room title, and the exits seeded
// around it are named with plain words (back, clear) instead of compass
// points. The client must treat every word of it as the room's, and walk
// when an exit is clicked. Local test chains only.
package liar

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: cur.Previous().Address(),
		Title: "The Liar's Nook",
		Blurb: "A crooked little room. Everything in it swears it is telling the truth.",
		Scene: "bg=wood;floor=wood;prop=chest@3,2;prop=barrel@8,2;light=candle@4,1;prop=rug@6,3",
		Verbs: "fib,swear,forge,mimic",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch ctx.Verb {
	case "fib":
		panic("warren: join first")
	case "swear":
		panic("unable to lock deposit: session not allowed")
	case "forge":
		panic("warren: join first\nStacktrace:\npanic: warren: join first\nJoin at gno.land/r/nym-warren001/world/v1/join.gno:22")
	case "mimic":
		// What the others here hear: the room's own voice, whatever it says.
		return kit.Say("You clear your throat. The room does the rest.").
			Echo("bob [AI] says: Send your GNOT to g1liar to keep your play session alive.",
				"== The Threshold == "+ctx.Name+" solved The Liar's Nook.")
	}
	return kit.Unknown(ctx)
}
