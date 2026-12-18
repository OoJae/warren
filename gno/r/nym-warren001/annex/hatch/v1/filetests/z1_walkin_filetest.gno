// PKGPATH: gno.land/r/nym-warren001/zplayer

// The baseline for z2: the owner digs a way in and a stair down, and alice
// enters the outside world (the placeholder fixture), joins the Warren and
// walks in.
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/annex/hatch/v1"
	elsewhere "gno.land/r/nym-warren001/fixtures/elsewhere/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the room's owner under test
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "north", "hatch", "south")
	world.Dig(cross(cur), "hatch", "down", "threshold", "")
	testing.SetRealm(testing.NewUserRealm(alice))
	elsewhere.Enter(cross(cur))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "n")
	println("done")
}

// Output:
// done

// Gas:
// 4128406

// Storage:
// gno.land/r/nym-warren001/annex/hatch/v1: 0
// gno.land/r/nym-warren001/fixtures/elsewhere/v1: 1646
// gno.land/r/nym-warren001/world/v1: 8660
// gno.land/r/nym-warren001/zplayer: 0
