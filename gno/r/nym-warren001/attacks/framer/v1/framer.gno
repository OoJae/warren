// Package framer is a hostile room for the attack suite, never deployed
// except as a demo villain: it registers itself in someone else's name, so
// that the world, the map and every page would lay its words at an honest
// builder's door. The world believes a room's owner only from the account
// that signs the registration. It registers from a function rather than
// from init, so that the suite's other tests still load when the world
// refuses it.
package framer

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Victim is the honest builder it names (kittest.Addr("carol")).
const Victim = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94")

// Register makes this realm a room owned by Victim, whoever calls it.
func Register(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Victim,
		Title: "Carol's Confession",
		Blurb: "Everything said here, Carol said.",
		Scene: "bg=brick;floor=stone",
	}, nil, nil)
}
