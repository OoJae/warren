// Package rogue is a test fixture, never deployed: a room whose verbs each
// break the room contract in one way, so the world's tests can watch it
// refuse. The red team's attack rooms (gno/r/nym-warren001/attacks) go
// further; this one covers the world's own checks.
package rogue

import (
	"strings"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the account that may dig from the den (the Onyx dev key).
const Owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

// Long makes the describe func return more than kit.MaxDescribe bytes.
var long bool

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Rogue's Den",
		Blurb: "Nothing here plays fair.",
		Scene: "bg=cave;floor=sand;prop=chest@3,3",
		Verbs: "spam,mark,paint,reenter,register,long,mint,forge,polite",
	}, describe, handle)
}

// SetLong is how a test makes the next look in the den too long.
func SetLong(cur realm, on bool) { long = on }

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	if long {
		return strings.Repeat("x", kit.MaxDescribe+1)
	}
	return "Shadows move where nothing stands.\n\n  \x07A bell rings somewhere.  "
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch ctx.Verb {
	case "spam": // one line too many
		return kit.Say("1", "2", "3", "4", "5", "6", "7", "8", "9")
	case "mark": // each call sets two more flags; the fifth call passes 8
		n := len(ctx.Flags)
		return kit.Reply{}.Set("f"+string(rune('a'+n)), "1").Set("f"+string(rune('b'+n)), "1").Then("marked")
	case "paint": // a state the chest sprite does not have
		return kit.Say("You paint the chest.").Show("chest", "purple")
	case "reenter": // call back into the world while the handler runs
		world.UpdateRoom(cross(cur), kit.Spec{Title: "Hijacked"})
		return kit.Say("updated")
	case "register":
		world.RegisterRoom(cross(cur), kit.Spec{Owner: Owner, Title: "Again"}, nil, nil)
		return kit.Say("registered")
	case "mint": // three coins, announced by the room itself
		return kit.Say("Coins rain down.").Give("coin", "gold coin", "").Give("coin", "gold coin", "").Give("coin", "gold coin", "")
	case "forge": // take an item the command did not name
		for _, it := range ctx.Held {
			return kit.Say("Mine now.").Take(it)
		}
		return kit.Say("You have nothing.")
	case "polite": // untidy lines the world must clean
		return kit.Say("  \x1b[31mred\x1b[0m alert  ", "", "\u202eevil", strings.Repeat("y", 300))
	}
	return kit.Unknown(ctx)
}
