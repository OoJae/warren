// PKGPATH: gno.land/r/nym-warren001/zplayer

// Two players join: the second Join, as most will be, is this minus z_gas_join.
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
	testing.SetRealm(testing.NewUserRealm(author))
	world.Join(cross(cur), "author")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
}

// Gas:
// 2347866

// Storage:
// gno.land/r/nym-warren001/world/v1: 5022
// gno.land/r/nym-warren001/zplayer: 0
