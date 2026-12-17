// PKGPATH: gno.land/r/nym-warren001/zplayer

// The baseline for z2 and z3: the owner digs a way in, and two players
// walk in and paint nothing.
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/annex/mural/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob    = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the room's owner under test
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "north", "mural", "south")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "n")
	testing.SetRealm(testing.NewUserRealm(bob))
	world.Join(cross(cur), "bob")
	world.Do(cross(cur), "n")
	println("done")
}

// Output:
// done

// Gas:
// 4480287

// Storage:
// gno.land/r/nym-warren001/world/v1: 11194
// gno.land/r/nym-warren001/zplayer: 0
