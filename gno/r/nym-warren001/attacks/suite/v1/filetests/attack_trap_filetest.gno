// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (griefing: trap a player, sticky lock): a room claims the go verb
// (so it handles every exit, n included) and its describe func and handler
// start panicking once players are inside. Looking and walking fail, but
// home never runs the room's code, so the players walk out; and no one new
// can be pulled in, since entering runs describe and the move aborts. A
// panic in room code aborts the whole transaction on chain; under revive
// (tests only) it leaves the world's lock set, and the next wallet call
// clears it.
package zplayer

import (
	"strings"
	"testing"

	trap "gno.land/r/nym-warren001/attacks/trap/v1"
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
	world.Dig(cross(cur), "threshold", "south", "trap", "north")
	testing.SetRealm(testing.NewUserRealm(bob))
	world.Join(cross(cur), "bob")
	world.Do(cross(cur), "s")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	trap.Spring(cross(cur))
	println("look:", try(func() { world.Do(cross(cur), "look") }))
	println("go north:", try(func() { world.Do(cross(cur), "go north") }))
	println("n:", try(func() { world.Do(cross(cur), "n") }))
	println("stale lock:", try(func() { vandal.Remodel(cross(cur)) }))
	println(world.Do(cross(cur), "home"))
	println(strings.Contains(world.PlayerJSON("alice"), `"slug":"threshold"`))
	println("lock cleared:", try(func() { vandal.Remodel(cross(cur)) }))
	// (On chain the panic aborts the move; under revive alice's half-done
	// move is not rolled back, so nothing is checked after it.)
	println("enter:", try(func() { world.Do(cross(cur), "s") }))
	testing.SetRealm(testing.NewUserRealm(bob))
	world.Do(cross(cur), "home")
	println(strings.Contains(world.PlayerJSON("bob"), `"slug":"threshold"`))
}

// Output:
// look: trap: the walls close in
// go north: trap: you shall not pass
// n: trap: you shall not pass
// stale lock: warren: refused while a room's code is running
// == The Threshold ==
// A wide hall of worn stone, warm with torchlight: the crossroads at the heart of the Warren. Its doors lead to the first rooms; builders open new ways in from the portal hall. Type look to see where you are, 'hello to greet whoever is here, and help for everything else.
// Exits: south
// true
// lock cleared: ok
// enter: trap: the walls close in
// true
