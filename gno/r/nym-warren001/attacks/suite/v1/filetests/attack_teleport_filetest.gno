// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 teleport): a room's handler moves the player through exits the
// room does not have. The world checks Move against its own record of the
// room's exits; a real exit (the control case) works.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/attacks/teleport/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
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
	world.Dig(cross(cur), "threshold", "south", "teleport", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	println("teleport:", try(func() { world.Do(cross(cur), "teleport") }))
	println("shout:", try(func() { world.Do(cross(cur), "shout") }))
	println(strings.Contains(world.PlayerJSON("alice"), `"room":"gno.land/r/nym-warren001/attacks/teleport/v1"`))
	println(world.Do(cross(cur), "step"))
	println(strings.Contains(world.PlayerJSON("alice"), `"room":"gno.land/r/nym-warren001/world/v1"`))
}

// Output:
// teleport: warren: room teleport: move through an exit this room does not have: "throne-room"
// shout: warren: room teleport: move through an exit this room does not have: "North"
// true
// You step through a mirror.
// == The Threshold ==
// A wide hall of worn stone, warm with torchlight: the crossroads at the heart of the Warren. Its doors lead to the first rooms; builders open new ways in from the portal hall. Type look to see where you are, 'hello to greet whoever is here, and help for everything else.
// Exits: south
// true
