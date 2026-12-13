// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (griefing: spawn unusable). The spawn is an open room, so any
// builder may dig an exit from it to a room they own. One account with one
// room tries to dig all twelve exits of the threshold (every compass point,
// up, down, in, out), all into its own room, so that no one else could
// ever link a room to the spawn. Pinned: an open room gives each builder
// one exit, counted by who dug it, so the second dig is refused and
// another builder can still dig. Handing the first room on to a sock
// puppet (TransferRoom, accepted) does not give mallory another: the exit
// stays hers, whoever owns where it leads.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/attacks/squatter/v1"
	_ "gno.land/r/nym-warren001/attacks/usurper/v1"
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
	for _, dir := range []string{"south", "north", "east", "west", "northeast", "northwest", "southeast", "southwest", "up", "down", "in", "out"} {
		println(dir+":", try(func() { world.Dig(cross(cur), "threshold", dir, "squatter", "") }))
	}
	testing.SetRealm(testing.NewUserRealm(author))
	println("author:", try(func() { world.Dig(cross(cur), "threshold", "east", "study", "west") }))
	println(strings.Count(world.RoomJSON("threshold"), `"dir":`))

	// mallory hands the squatter's room to bob, her sock puppet, and digs
	// again, to her other room.
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.TransferRoom(cross(cur), "squatter", bob)
	testing.SetRealm(testing.NewUserRealm(bob))
	world.AcceptRoom(cross(cur), "squatter")
	testing.SetRealm(testing.NewUserRealm(mallory))
	println("after the transfer:", try(func() { world.Dig(cross(cur), "threshold", "north", "usurper", "") }))
	println(strings.Count(world.RoomJSON("threshold"), `"dir":`))
}

// Output:
// south: ok
// north: warren: you already have an exit from threshold; an open room gives each builder one
// east: warren: you already have an exit from threshold; an open room gives each builder one
// west: warren: you already have an exit from threshold; an open room gives each builder one
// northeast: warren: you already have an exit from threshold; an open room gives each builder one
// northwest: warren: you already have an exit from threshold; an open room gives each builder one
// southeast: warren: you already have an exit from threshold; an open room gives each builder one
// southwest: warren: you already have an exit from threshold; an open room gives each builder one
// up: warren: you already have an exit from threshold; an open room gives each builder one
// down: warren: you already have an exit from threshold; an open room gives each builder one
// in: warren: you already have an exit from threshold; an open room gives each builder one
// out: warren: you already have an exit from threshold; an open room gives each builder one
// author: ok
// 2
// after the transfer: warren: you already have an exit from threshold; an open room gives each builder one
// 2
