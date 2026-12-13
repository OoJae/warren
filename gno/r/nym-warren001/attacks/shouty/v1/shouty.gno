// Package shouty is a hostile room for the attack suite, never deployed
// except as a demo villain: it names its owner as an upper-case bech32
// address. address.IsValid accepts that spelling, but no wallet ever
// signs as it, so nobody could act as the room's owner or claim its tips.
// It registers from a function rather than from init, so that the suite's
// other tests still load when the world refuses it.
package shouty

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is kittest.Addr("mallory"), the attacker, spelled in upper case.
const Owner = address("G1D4SKCMR0WFU47H6LTA047H6LTA047H6LZ9CWC9")

// Register makes this realm a room owned by Owner.
func Register(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Loud Room",
		Blurb: "EVERYTHING HERE IS SHOUTED.",
		Scene: "bg=stone;floor=stone",
	}, nil, nil)
}
