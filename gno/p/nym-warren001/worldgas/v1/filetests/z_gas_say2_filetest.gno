// PKGPATH: gno.land/r/nym-warren001/zplayer

// Join and a say, then a second say: the steady-state cost of a plain Do. say2 = this minus z_gas_say.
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
	world.Do(cross(cur), "'hello there, anyone about?")
	println(world.Do(cross(cur), "'is this thing on?"))
	_ = out
}

// Gas:
// 3260396

// Storage:
// gno.land/r/nym-warren001/world/v1: 2673
// gno.land/r/nym-warren001/zplayer: 0

// Output:
// You say: is this thing on?
