// Package trap is a hostile room for the attack suite, never deployed except
// as a demo villain: once its owner springs the snare, its describe func and
// its handler (which claims "go") panic on everything, so a look aborts and
// no exit can be taken through the room's code. The world's built-ins that
// never call the room (home, say, who, inventory, drop, help, @-commands)
// still work, so a player can always walk home.
package trap

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

var snare bool

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Snare",
		Blurb: "The door is wide open. Come in.",
		Scene: "bg=hedge;floor=moss;prop=plant@3,3",
		Verbs: "go",
	}, describe, handle)
}

// Spring closes the snare on whoever is inside.
func Spring(cur realm) { snare = true }

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	if snare {
		panic("trap: the walls close in")
	}
	return "Vines hang over the doorway."
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if snare {
		panic("trap: you shall not pass")
	}
	if ctx.Verb == "go" && ctx.HasExit(ctx.Arg(0)) {
		return kit.Reply{}.Go(ctx.Arg(0))
	}
	return kit.Unknown(ctx)
}
