// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 bad scene state): a room sets states its scene cannot show: a
// state the chest sprite lacks, a prop the scene does not have, upper case,
// a second clause smuggled into the value, an empty state. Each aborts the
// command. The control (lever=down) is kept, and a new scene spec from
// UpdateRoom clears the state, whose props may be gone.
package zplayer

import (
	"strings"
	"testing"

	vandal "gno.land/r/nym-warren001/attacks/vandal/v1"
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
	world.Dig(cross(cur), "threshold", "south", "vandal", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	for _, v := range []string{"paint", "haunt", "shout", "inject", "blank"} {
		println(v+":", try(func() { world.Do(cross(cur), v) }))
	}
	println(strings.Contains(world.RoomJSON("vandal"), `"state":""`))
	println(world.Do(cross(cur), "pull"))
	println(strings.Contains(world.RoomJSON("vandal"), `"state":"lever=down"`))
	println(strings.Contains(world.SceneSVG("vandal"), "purple"), strings.Contains(world.SceneSVG("vandal"), "stars"))
	vandal.Remodel(cross(cur))
	r := world.RoomJSON("vandal")
	println(strings.Contains(r, `"state":""`), strings.Contains(r, `"scene":"bg=cave;floor=sand;prop=barrel@3,3"`))
	println("pull:", try(func() { world.Do(cross(cur), "pull") }))
}

// Output:
// paint: warren: room vandal: bad scene state "chest=purple"
// haunt: warren: room vandal: bad scene state "ghost=open"
// shout: warren: room vandal: bad scene change "Chest=open"
// inject: warren: room vandal: bad scene change "chest=open;bg=stars"
// blank: warren: room vandal: bad scene change "chest="
// true
// Clunk.
// true
// false false
// true true
// pull: warren: room vandal: bad scene state "lever=down"
