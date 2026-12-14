// PKGPATH: gno.land/r/nym-warren001/zplayer

// As z1, then alice and bob paint a tile each. The mural's realm stores
// no more bytes (its Storage line is 0): each paint rewrites one byte of a
// fixed array. The world stores each painter's cooldown flag.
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
	testing.SetRealm(testing.NewUserRealm(alice))
	println(world.Do(cross(cur), "paint 1 1 r"))
	testing.SetRealm(testing.NewUserRealm(bob))
	println(world.Do(cross(cur), "paint 2 1 b"))
}

// Output:
// You paint tile 1,1 red. Examine the mural to see it.
// You paint tile 2,1 blue. Examine the mural to see it.

// Gas:
// 7089749

// Storage:
// gno.land/r/nym-warren001/annex/mural/v1: 0
// gno.land/r/nym-warren001/world/v1: 12842
// gno.land/r/nym-warren001/zplayer: 0
