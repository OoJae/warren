// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (gaming first solvers). A room remembers its first ten solvers by
// name. A player's solved mark lives in their own record, which Leave
// deletes, so one account can solve, leave, join again under the same name
// and solve again, and could once fill every first-solver slot by itself.
// Pinned: a name is listed among a room's first solvers once.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob     = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
)

// try runs f and returns what it panicked with, or "ok".
func try(f func()) string {
	switch v := revive(f).(type) {
	case nil:
		return "ok"
	case string:
		return v
	case error:
		return v.Error()
	}
	return "panic"
}

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "east", "study", "west")
	testing.SetRealm(testing.NewUserRealm(mallory))
	for i := 0; i < 3; i++ {
		world.Join(cross(cur), "mallory")
		world.Do(cross(cur), "e")
		world.Do(cross(cur), "answer shadow")
		world.Leave(cross(cur))
	}
	r := world.RoomJSON("study")
	println(r[strings.Index(r, `"firstSolvers"`):strings.Index(r, `,"flags"`)])
}

// Output:
// "firstSolvers":["mallory"]
