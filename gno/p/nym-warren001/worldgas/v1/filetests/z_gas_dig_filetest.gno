// PKGPATH: gno.land/r/nym-warren001/zplayer

// The author joins, then digs one exit from the Threshold into the study.
// one-way Dig = this minus z_gas_join (a builder operation, outside the §9.6 budgets).
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Join(cross(cur), "author")
	world.Dig(cross(cur), "threshold", "east", "study", "")
	println("dug")
}

// Output:
// dug

// Gas:
// 2449810

// Storage:
// gno.land/r/nym-warren001/world/v1: 6070
// gno.land/r/nym-warren001/zplayer: 0
