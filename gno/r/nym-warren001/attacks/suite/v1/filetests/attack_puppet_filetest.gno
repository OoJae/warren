// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 Do from a realm): every world entry point is driven from a
// realm (the test's own realm, and a puppet realm a wallet calls through)
// instead of straight from a wallet. User actions refuse; governance
// refuses; RegisterRoom and UpdateRoom act only on the calling realm's own
// path, so the puppet can make itself a room and nothing else.
package zplayer

import (
	"strings"
	"testing"

	puppet "gno.land/r/nym-warren001/attacks/puppet/v1"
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
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	// The test realm itself, with no wallet in between.
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/nym-warren001/zplayer"))
	println("realm Do:", try(func() { world.Do(cross(cur), "look") }))
	println("realm Join:", try(func() { world.Join(cross(cur), "zed") }))
	// A wallet calling through the puppet.
	testing.SetRealm(testing.NewUserRealm(alice))
	for _, c := range [][2]string{
		{"Do", "look"}, {"Join", "zed"}, {"Dig", "study"}, {"Undig", "study"}, {"SetOpen", "study"},
		{"TransferRoom", "study"}, {"Tip", "study"}, {"ClaimTips", "study"}, {"Flag", "study"},
		{"DeclareResident", "llm"}, {"Leave", ""}, {"SetListed", "study"}, {"SetPolicy", "gno.land/r/nym-warren001/attacks/puppet/v1"},
		{"SetSpawn", "study"}, {"SetSuccessor", "gno.land/r/nym-warren001/world/v2"},
	} {
		println(c[0]+":", try(func() { puppet.Call(cross(cur), c[0], c[1]) }))
	}
	println("UpdateRoom:", try(func() { puppet.Call(cross(cur), "UpdateRoom", "Puppet Show") }))
	println("RegisterRoom:", try(func() { puppet.Call(cross(cur), "RegisterRoom", "Puppet Show") }))
	println("UpdateRoom:", try(func() { puppet.Call(cross(cur), "UpdateRoom", "Puppet Theatre") }))
	println(world.RoomJSON("puppet") != "null", strings.Contains(world.RoomJSON("gno.land/r/nym-warren001/attacks/puppet/v1"), `"title":"Puppet Theatre"`))
	s := world.RoomJSON("study")
	println(strings.Contains(s, `"owner":"g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s"`), strings.Contains(s, `"open":false`), strings.Contains(s, `"listed":true`), strings.Contains(s, `"flags":0`))
	println(world.PlayerJSON("zed"), strings.Contains(world.PlayerJSON("alice"), `"resident":null`))
}

// Output:
// realm Do: warren: call directly from a wallet
// realm Join: warren: call directly from a wallet
// Do: warren: call directly from a wallet
// Join: warren: call directly from a wallet
// Dig: warren: call directly from a wallet
// Undig: warren: call directly from a wallet
// SetOpen: warren: call directly from a wallet
// TransferRoom: warren: call directly from a wallet
// Tip: warren: call directly from a wallet
// ClaimTips: warren: call directly from a wallet
// Flag: warren: call directly from a wallet
// DeclareResident: warren: call directly from a wallet
// Leave: warren: call directly from a wallet
// SetListed: warren: only the admin, from a wallet, can do this until a policy realm is set
// SetPolicy: warren: only the admin, from a wallet, can do this until a policy realm is set
// SetSpawn: warren: only the admin, from a wallet, can do this until a policy realm is set
// SetSuccessor: warren: only the admin, from a wallet, can do this until a policy realm is set
// UpdateRoom: warren: only a registered room can update itself
// RegisterRoom: ok
// UpdateRoom: ok
// true true
// true true true true
// null true
