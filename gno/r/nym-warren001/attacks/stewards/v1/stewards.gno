// Package stewards is a stand-in policy realm for the attack suite, never
// deployed: a careless policy that lists and unlists for anyone who asks
// (it takes governance with Accept once the admin offers it). Even so, the
// world refuses it while a room's code is running, so a room cannot reach
// governance through a policy that trusts it (attacks/usurper).
package stewards

import (
	world "gno.land/r/nym-warren001/world/v1"
)

// Accept takes the governance SetPolicy offered this realm.
func Accept(cur realm) {
	world.AcceptPolicy(cross(cur))
}

// Unlist unlists room, for anyone.
func Unlist(cur realm, room string) {
	world.SetListed(cross(cur), room, false)
}

// List lists room, for anyone.
func List(cur realm, room string) {
	world.SetListed(cross(cur), room, true)
}

// Succeed offers the succession to the world at path, for anyone.
func Succeed(cur realm, path string) {
	world.SetSuccessor(cross(cur), path)
}
