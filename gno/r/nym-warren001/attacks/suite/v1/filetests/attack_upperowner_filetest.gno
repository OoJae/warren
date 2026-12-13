// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (unreachable owner). address.IsValid accepts an upper-case bech32
// spelling, but every wallet signs as the lower-case one, so a room
// transferred to (or registered with) an upper-case owner would have an
// owner no one can ever be: it could not be opened, transferred or dug
// from again, and its tips would be stuck in the jar. A transfer to one's
// own address in upper case would also slip past the "already yours"
// check. Pinned: the world refuses any address that is not in canonical
// lower-case form.
package zplayer

import (
	"strings"
	"testing"

	shouty "gno.land/r/nym-warren001/attacks/shouty/v1"
	_ "gno.land/r/nym-warren001/attacks/squatter/v1"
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
	const upper = address("G1D4SKCMR0WFU47H6LTA047H6LTA047H6LZ9CWC9") // mallory, in upper case
	println("register:", try(func() { shouty.Register(cross(cur)) }))
	testing.SetRealm(testing.NewUserRealm(mallory))
	println("transfer:", try(func() { world.TransferRoom(cross(cur), "squatter", upper) }))
	println(strings.Contains(world.RoomJSON("squatter"), `"owner":"g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9"`))
	println("open:", try(func() { world.SetOpen(cross(cur), "squatter", true) }))
}

// Output:
// register: warren: room owner is not a valid address
// transfer: warren: "G1D4SKCMR0WFU47H6LTA047H6LTA047H6LZ9CWC9" is not a valid address
// true
// open: ok
