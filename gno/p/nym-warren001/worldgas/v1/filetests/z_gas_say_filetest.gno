// PKGPATH: gno.land/r/nym-warren001/zplayer

// Join, then a plain say. say = this minus z_gas_join (§9.6 budget: 300 B storage growth).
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
	println(world.Do(cross(cur), "'hello there, anyone about?"))
	_ = out
}

// Gas:
// 2544026

// Storage:
// gno.land/r/nym-warren001/world/v1: 2616
// gno.land/r/nym-warren001/zplayer: 0

// Output:
// You say: hello there, anyone about?
