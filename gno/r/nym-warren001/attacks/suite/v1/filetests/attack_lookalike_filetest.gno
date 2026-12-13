// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (griefing: lookalike items). A room grants feathers named "Silver
// Feather" and "silver feather!" to a player who holds the Dusty Study's
// real "silver feather". The three read the same to the parser but differ
// as strings, so the world used to ask "Which do you mean" for every
// command that named a feather, and no answer resolved it: none of the
// three, the real one included, could be dropped, given or examined again.
// Two items with the same name but different kinds produced a garbled
// question ("the  or the silver feather?"). Pinned here: items that read
// the same are the same for picking (the first will do); a question tells
// same-named items apart by kind; and a command that says exactly an
// item's kind (or name) chooses it.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/attacks/clog/v1"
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
	world.Dig(cross(cur), "threshold", "south", "clog", "north")
	for _, p := range []struct {
		addr address
		name string
	}{{alice, "alice"}, {bob, "bob"}} {
		testing.SetRealm(testing.NewUserRealm(p.addr))
		world.Join(cross(cur), p.name)
		world.Do(cross(cur), "e")
		world.Do(cross(cur), "answer shadow")
		world.Do(cross(cur), "w")
		world.Do(cross(cur), "s")
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Do(cross(cur), "mirror")
	for i := 0; i < 3; i++ {
		println(strings.HasPrefix(world.Do(cross(cur), "drop feather"), "You drop the "))
	}
	println(world.Do(cross(cur), "inventory"))

	testing.SetRealm(testing.NewUserRealm(bob))
	world.Do(cross(cur), "twin")
	println(world.Do(cross(cur), "drop silver feather"))
	println(world.Do(cross(cur), "drop feather"))
	println(world.Do(cross(cur), "inventory"))
}

// Output:
// true
// true
// true
// You carry nothing.
// Which do you mean: the silver feather (feather) or the silver feather (quill)?
// You drop the silver feather.
// You carry: silver feather (quill, from The Junk Shop).
