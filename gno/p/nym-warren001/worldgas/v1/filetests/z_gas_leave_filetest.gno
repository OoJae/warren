// PKGPATH: gno.land/r/nym-warren001/zplayer

// Join, then Leave. leave = this minus z_gas_join; storage goes down by what
// the chain refunds the leaver.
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
	world.Join(cross(cur), "alice")
	world.Leave(cross(cur))
}

// Gas:
// 1909535

// Storage:
// gno.land/r/nym-warren001/world/v1: 296
// gno.land/r/nym-warren001/zplayer: 0
