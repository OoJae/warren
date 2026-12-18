// PKGPATH: gno.land/r/nym-warren001/zplayer

// Gas and storage of Join (§9.6 budget: 5M gas, 3 KB). Baseline for z_gas_look and z_gas_say.
package zplayer

import (
	"testing"

	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // testutils.TestAddress("alice")
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(alice))
	out := world.Join(cross(cur), "alice")
	println(out)
}

// Gas:
// 1651091

// Storage:
// gno.land/r/nym-warren001/world/v1: 2524
// gno.land/r/nym-warren001/zplayer: 0

// Output:
// Welcome to the Warren, alice!
// == The Threshold ==
// A wide hall of worn stone, warm with torchlight: the crossroads at the heart of the Warren. Its doors lead to the first rooms; builders open new ways in from the portal hall. Type look to see where you are, 'hello to greet whoever is here, and help for everything else.
// Exits: none
