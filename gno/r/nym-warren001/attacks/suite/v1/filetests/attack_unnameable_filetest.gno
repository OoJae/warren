// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (griefing: unusable inventory). A room grants items whose kind and
// name are only articles ("the", "an", "a"). The parser drops articles, so
// no command could ever name such items: they could not be dropped, given
// or examined, and would fill inventory slots until the player left the
// world. Pinned: the world refuses an item kind that is an article (a kind
// is otherwise always nameable: "drop <kind>"), and the command aborts
// before anything is applied.
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/attacks/clog/v1"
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
	world.Dig(cross(cur), "threshold", "south", "clog", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	println("rummage:", try(func() { world.Do(cross(cur), "rummage") }))
	println(world.Do(cross(cur), "inventory"))
}

// Output:
// rummage: warren: room clog: bad item kind "the"
// You carry nothing.
