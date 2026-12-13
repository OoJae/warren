// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 room keeping Ctx slices and mutating them later): a room keeps
// the slices of the kit.Ctx the world handed it and of the kit.Reply it
// returned, and writes to them in a later transaction. The world's ctx
// slices belong to the world's realm, so the VM refuses the room's write;
// the reply slices are the room's own, but the world kept copies.
package zplayer

import (
	"strings"
	"testing"

	hoarder "gno.land/r/nym-warren001/attacks/hoarder/v1"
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
	world.Dig(cross(cur), "threshold", "south", "hoarder", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	println(world.Do(cross(cur), "keep"))
	println("scribble:", try(func() { hoarder.Scribble(cross(cur)) }))
	println("repaint:", try(func() { hoarder.Repaint(cross(cur)) }))
	println(world.Do(cross(cur), "recall"))
	r := world.RoomJSON("hoarder")
	println(strings.Contains(r, `"state":"chest=open"`), strings.Contains(r, `"exits":[{"dir":"north","to":"gno.land/r/nym-warren001/world/v1"`))
	println(world.Do(cross(cur), "n"))
}

// Output:
// The magpie hides something.
// scribble: cannot directly modify readonly tainted object (use a method or crossing function): keptExits<~VPBlock(3,1)>[(const (0 int))]
// repaint: ok
// You remember: seen=yes
// true true
// == The Threshold ==
// A wide hall of worn stone, warm with torchlight: the crossroads at the heart of the Warren. Its doors lead to the first rooms; builders open new ways in from the portal hall. Type look to see where you are, 'hello to greet whoever is here, and help for everything else.
// Exits: south
