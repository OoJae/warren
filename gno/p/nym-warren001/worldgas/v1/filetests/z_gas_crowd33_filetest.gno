// PKGPATH: gno.land/r/nym-warren001/zplayer

// 33 players join. The steady-state cost of a Join, once the index
// shelves exist, is z_gas_crowd33 minus z_gas_crowd32.
package zplayer

import (
	"chain"
	"strconv"
	"testing"

	world "gno.land/r/nym-warren001/world/v1"
)

func main(cur realm) {
	for i := 0; i < 33; i++ {
		testing.SetRealm(testing.NewUserRealm(chain.PackageAddress("gno.land/r/crowd/p" + strconv.Itoa(i))))
		world.Join(cross(cur), "player"+strconv.Itoa(i))
	}
}

// Gas:
// 42100391

// Storage:
// gno.land/r/nym-warren001/world/v1: 82423
// gno.land/r/nym-warren001/zplayer: 0
