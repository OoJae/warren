// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (flag stuffing). A player may flag a room once. When the mark was
// kept in the player's own record, which Leave deletes, one account could
// flag, leave, join again under the same name and flag again, as often as
// it liked, pushing honest reports out of the room's flag ring. Pinned:
// the room keeps the addresses that flagged it, so the second flag from
// the same address is refused, Leave or not.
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
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Join(cross(cur), "mallory")
	world.Flag(cross(cur), "study", "boring")
	println("again:", try(func() { world.Flag(cross(cur), "study", "boring") }))
	world.Leave(cross(cur))
	world.Join(cross(cur), "mallory")
	println("after leave:", try(func() { world.Flag(cross(cur), "study", "boring") }))
	println(strings.Contains(world.RoomJSON("study"), `"flags":1,`))
}

// Output:
// again: warren: you have already flagged study
// after leave: warren: you have already flagged study
// true
