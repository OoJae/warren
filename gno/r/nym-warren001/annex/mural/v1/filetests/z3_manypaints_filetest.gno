// PKGPATH: gno.land/r/nym-warren001/zplayer

// As z2, then 30 more paints each, waiting out the cooldown between them:
// the mural's realm still stores 0 bytes, and the world only a few bytes
// more than in z2 (the second write of each cooldown flag grows its slice
// once; later writes replace it at the same length).
package zplayer

import (
	"strconv"
	"testing"

	mural "gno.land/r/nym-warren001/annex/mural/v1"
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
	colours := "roygbpwk"
	for i := 0; i < 30; i++ {
		testing.SkipHeights(mural.Cooldown)
		testing.SetRealm(testing.NewUserRealm(alice))
		world.Do(cross(cur), "paint "+strconv.Itoa(1+i)+" 3 "+colours[i%8:i%8+1])
		testing.SetRealm(testing.NewUserRealm(bob))
		world.Do(cross(cur), "paint "+strconv.Itoa(1+i)+" 5 "+colours[(i+1)%8:(i+1)%8+1])
	}
	println(mural.Pixels())
}

// Output:
// You paint tile 1,1 red. Examine the mural to see it.
// You paint tile 2,1 blue. Examine the mural to see it.
// rb..............................
// ................................
// roygbpwkroygbpwkroygbpwkroygbp..
// ................................
// oygbpwkroygbpwkroygbpwkroygbpw..
// ................................
// ................................

// Gas:
// 103825711

// Storage:
// gno.land/r/nym-warren001/annex/mural/v1: 0
// gno.land/r/nym-warren001/world/v1: 12930
// gno.land/r/nym-warren001/zplayer: 0
