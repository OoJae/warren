// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 double registration, registration from a user or a run): a
// realm registers itself again, registers a sub-realm identity (cur.Sub) as
// a second room, and updates through it; a wallet, a run (an /e/ realm)
// and the world's own path try to register. One realm, one room.
package zplayer

import (
	"chain/runtime"
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kit/v1"
	twice "gno.land/r/nym-warren001/attacks/twice/v1"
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
	spec := kit.Spec{Owner: mallory, Title: "Run Room"}
	println("again:", try(func() { twice.Again(cross(cur)) }))
	println("annex:", try(func() { twice.Annex(cross(cur)) }))
	println("annex update:", try(func() { twice.AnnexUpdate(cross(cur)) }))
	testing.SetRealm(testing.NewUserRealm(mallory))
	println("wallet:", try(func() { world.RegisterRoom(cross(cur), spec, nil, nil) }))
	println("wallet update:", try(func() { world.UpdateRoom(cross(cur), spec) }))
	testing.SetRealm(runtime.NewRealm(mallory, "gno.land/e/"+string(mallory)+"/run"))
	println("run:", try(func() { world.RegisterRoom(cross(cur), spec, nil, nil) }))
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/nym-warren001/world/v1"))
	println("world:", try(func() { world.RegisterRoom(cross(cur), spec, nil, nil) }))
	println("world update:", try(func() { world.UpdateRoom(cross(cur), spec) }))
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/nym-warren001/zplayer/unregistered"))
	println("stranger update:", try(func() { world.UpdateRoom(cross(cur), spec) }))
	r := world.RoomJSON("twice")
	println(strings.Contains(r, `"title":"The Twin Gardens"`), world.RoomJSON("annex"), world.RoomJSON("twice-2"))
}

// Output:
// again: warren: room already registered: gno.land/r/nym-warren001/attacks/twice/v1
// annex: warren: rooms must be realms under gno.land/r/, not gno.land/r/nym-warren001/attacks/twice/v1#annex
// annex update: warren: only a registered room can update itself
// wallet: warren: rooms are registered by a deployed realm, not by a user or a run
// wallet update: warren: only a registered room can update itself
// run: warren: rooms are registered by a deployed realm, not by a user or a run
// world: warren: the world is not a room
// world update: warren: only a registered room can update itself
// stranger update: warren: only a registered room can update itself
// true null null
