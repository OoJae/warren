// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (griefing: others pay deposits): a scenery room's describe func
// appends 2 kB to its own realm's storage on every look. The bytes land in
// the room's realm, under its authority, and the storage deposit for them
// is charged to whoever signed the look. The world cannot stop a room's
// code from writing its own state; this pins the cost, so a player's
// client must cap it (MsgCall max_deposit). See the bugs/followups.
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/attacks/leech/v1"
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
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "south", "leech", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	for i := 0; i < 5; i++ {
		world.Do(cross(cur), "look")
	}
	println("done")
}

// Output:
// done

// Storage:
// gno.land/r/nym-warren001/attacks/leech/v1: 12709
// gno.land/r/nym-warren001/world/v1: 8137
// gno.land/r/nym-warren001/zplayer: 0
