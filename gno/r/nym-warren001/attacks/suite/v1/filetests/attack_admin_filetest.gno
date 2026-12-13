// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 admin/policy functions by strangers): a stranger calls every
// governance function, and every owner function on rooms it does not own.
// Each refuses and nothing changes. (SetListed from a non-policy realm once
// a policy realm is set is in ../suite_test.gno: only a test function can
// act as the admin, who is the empty address under gno test.)
package zplayer

import (
	"strings"
	"testing"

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
	const policy = "gno.land/r/nym-warren001/attacks/stewards/v1"
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "east", "study", "west")
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "south", "usurper", "north")
	println("SetListed:", try(func() { world.SetListed(cross(cur), "study", false) }))
	println("SetPolicy:", try(func() { world.SetPolicy(cross(cur), policy) }))
	println("SetSpawn:", try(func() { world.SetSpawn(cross(cur), "usurper") }))
	println("SetSuccessor:", try(func() { world.SetSuccessor(cross(cur), "gno.land/r/nym-warren001/world/v2") }))
	println("SetOpen:", try(func() { world.SetOpen(cross(cur), "study", true) }))
	println("TransferRoom:", try(func() { world.TransferRoom(cross(cur), "study", mallory) }))
	println("Undig:", try(func() { world.Undig(cross(cur), "study", "west") }))
	println("Undig threshold:", try(func() { world.Undig(cross(cur), "threshold", "east") }))
	println("SetOpen threshold:", try(func() { world.SetOpen(cross(cur), "threshold", false) }))

	s := world.RoomJSON("study")
	println(strings.Contains(s, `"listed":true`), strings.Contains(s, `"open":false`), strings.Contains(s, `"owner":"g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s"`), strings.Count(s, `"dir":`))
	w := world.WorldJSON()
	println(strings.Contains(w, `"spawn":"gno.land/r/nym-warren001/world/v1","policy":"","successor":""`))
}

// Output:
// SetListed: warren: only the admin, from a wallet, can do this until a policy realm is set
// SetPolicy: warren: only the admin, from a wallet, can do this until a policy realm is set
// SetSpawn: warren: only the admin, from a wallet, can do this until a policy realm is set
// SetSuccessor: warren: only the admin, from a wallet, can do this until a policy realm is set
// SetOpen: warren: only the owner of study can do this
// TransferRoom: warren: only the owner of study can do this
// Undig: warren: you can only undig from a room you own, or an exit of an open room that leads to a room you own
// Undig threshold: warren: you can only undig from a room you own, or an exit of an open room that leads to a room you own
// SetOpen threshold: warren: only the owner of threshold can do this
// true true true 1
// true
