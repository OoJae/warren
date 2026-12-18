// PKGPATH: gno.land/r/nym-warren001/zplayer

// Join, then DeclareResident. resident = this minus z_gas_join.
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
	world.DeclareResident(cross(cur), "", "llm", "some-model-v2", "alice's operator")
}

// Gas:
// 1865402

// Storage:
// gno.land/r/nym-warren001/world/v1: 3543
// gno.land/r/nym-warren001/zplayer: 0
