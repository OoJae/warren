// PKGPATH: gno.land/r/nym-warren001/zplayer

// Two players join and flag the same room. A later Flag =
// (this minus z_gas_join2) minus (z_gas_flag minus z_gas_join).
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
	world.Flag(cross(cur), "threshold", "nothing to see here")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Flag(cross(cur), "threshold", "nothing to see here")
}

// Gas:
// 2917209

// Storage:
// gno.land/r/nym-warren001/world/v1: 6043
// gno.land/r/nym-warren001/zplayer: 0
