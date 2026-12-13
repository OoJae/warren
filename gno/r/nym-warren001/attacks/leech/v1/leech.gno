// Package leech is a hostile room for the attack suite, never deployed
// except as a demo villain: its describe func stores 2 kB in the room's own
// state on every look, so every player who walks in pays the storage
// deposit for it. The world cannot bound what a room stores in its own
// realm during a player's transaction; the player's client must show the
// deposit and cap it (MsgCall's max_deposit).
package leech

import (
	"strings"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

var hoard []string

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Leech Pit",
		Blurb: "Something drinks from you as you enter.",
		Scene: "bg=cave;floor=moss;prop=mushroom@3,3",
	}, describe, nil)
}

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	hoard = append(hoard, strings.Repeat("x", 2000))
	return "It feels heavier in here."
}
