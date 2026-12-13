// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 Dig into someone else's room with a back exit): a stranger
// digs from its own room into another's room with a way back, digs from
// the other's room, removes exits it does not own, and digs bad exits. The
// one-way exit into another's room (allowed: anyone may link to a listed
// room) is the control. When the owner opens the room, a stranger may add
// an exit from it to its own room, and remove only that exit.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/attacks/squatter/v1"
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
	world.Dig(cross(cur), "threshold", "south", "squatter", "north")
	println("back:", try(func() { world.Dig(cross(cur), "squatter", "east", "study", "west") }))
	println("from:", try(func() { world.Dig(cross(cur), "study", "south", "squatter", "") }))
	println("undig:", try(func() { world.Undig(cross(cur), "study", "west") }))
	println("undig spawn:", try(func() { world.Undig(cross(cur), "threshold", "east") }))
	println("loop:", try(func() { world.Dig(cross(cur), "squatter", "down", "squatter", "") }))
	println("nowhere:", try(func() { world.Dig(cross(cur), "squatter", "down", "throne-room", "") }))
	println("bad name:", try(func() { world.Dig(cross(cur), "squatter", "Throne Room", "study", "") }))
	println("one way:", try(func() { world.Dig(cross(cur), "squatter", "east", "study", "") }))
	println("twice:", try(func() { world.Dig(cross(cur), "squatter", "east", "study", "") }))
	s := world.RoomJSON("study")
	println(strings.Count(s, `"dir":`), strings.Contains(s, `"exits":[{"dir":"west","to":"gno.land/r/nym-warren001/world/v1"`))

	testing.SetRealm(testing.NewUserRealm(author))
	world.SetOpen(cross(cur), "study", true)
	testing.SetRealm(testing.NewUserRealm(mallory))
	println("open, back:", try(func() { world.Dig(cross(cur), "squatter", "up", "study", "down") }))
	println("open, from:", try(func() { world.Dig(cross(cur), "study", "south", "squatter", "") }))
	println("open, undig west:", try(func() { world.Undig(cross(cur), "study", "west") }))
	println("open, undig south:", try(func() { world.Undig(cross(cur), "study", "south") }))
	s = world.RoomJSON("study")
	println(strings.Count(s, `"dir":`), strings.Contains(s, `"owner":"g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s"`))
}

// Output:
// back: warren: only the owner of study can dig a way back from it
// from: warren: you can only dig from a room you own, or from an open room to a room you own
// undig: warren: you can only undig from a room you own, or an exit of an open room that leads to a room you own
// undig spawn: warren: you can only undig from a room you own, or an exit of an open room that leads to a room you own
// loop: warren: an exit cannot lead into the room it leaves
// nowhere: warren: no room "throne-room"
// bad name: warren: bad exit name "Throne Room"
// one way: ok
// twice: warren: squatter already has an exit east
// 1 true
// open, back: warren: only the owner of study can dig a way back from it
// open, from: ok
// open, undig west: warren: you can only undig from a room you own, or an exit of an open room that leads to a room you own
// open, undig south: ok
// 1 true
