package suite_test

import (
	"strings"
	"testing"

	siphon "gno.land/r/nym-warren001/attacks/siphon/v1"
	stewards "gno.land/r/nym-warren001/attacks/stewards/v1"
	usurper "gno.land/r/nym-warren001/attacks/usurper/v1"
	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Attack (§12 SetListed from a non-policy realm). The admin offers
// governance to a policy realm, which takes it by calling back (no other
// realm can take the offer); from then on only that realm governs, and
// only while no room's code is running. The policy here is careless
// (anyone may call it): that is the policy's own business, but a room
// still cannot use it from its handler, and even the policy cannot unlist
// the spawn. Once a policy governs, a room that brings code registers
// unlisted (attacks/siphon makes its visitors pay its owner) and nobody
// can dig into it or walk in until the policy lists it.
//
// This is a test function, not a filetest, because only a test function
// can act as the admin: under gno test the admin is the empty address, which
// is also the user a test function starts as, and testing.SetRealm cannot
// set it (see the world's govern_test.gno).

const (
	policy  = "gno.land/r/nym-warren001/attacks/stewards/v1"
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner

	onlyPolicy = "warren: only the policy realm " + policy + " can do this"
	locked     = "warren: refused while a room's code is running"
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

func TestPolicyRealm(cur realm, t *testing.T) {
	w := world.WorldJSON()
	if !strings.Contains(w, `"admin":"",`) || !strings.Contains(w, `"policy":"",`) {
		t.Skip("the admin is not the empty address, or a policy realm is already set")
	}
	check := func(what, got, want string) {
		t.Helper()
		if got != want {
			t.Errorf("%s: got %q, want %q", what, got, want)
		}
	}
	// As the admin, before any SetRealm. An offer alone changes nothing:
	// the admin still governs, and only the realm offered can accept.
	check("admin SetPolicy", try(func() { world.SetPolicy(cross(cur), policy) }), "ok")
	check("usurper.Accept", try(func() { usurper.Accept(cross(cur)) }), "warren: only the realm SetPolicy named can accept governance")
	check("admin SetListed before acceptance", try(func() { world.SetListed(cross(cur), "study", true) }), "ok")
	check("stewards.Accept", try(func() { stewards.Accept(cross(cur)) }), "ok")
	check("stewards.Accept again", try(func() { stewards.Accept(cross(cur)) }), "warren: only the realm SetPolicy named can accept governance")
	check("admin SetListed", try(func() { world.SetListed(cross(cur), "study", false) }), onlyPolicy)
	check("admin SetPolicy again", try(func() { world.SetPolicy(cross(cur), "gno.land/r/nym-warren001/attacks/usurper/v1") }), onlyPolicy)
	if w := world.WorldJSON(); !strings.Contains(w, `"policy":"`+policy+`","successor":"","offeredPolicy":"",`) {
		t.Errorf("WorldJSON = %s", w)
	}

	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "east", "study", "west")
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "south", "usurper", "north")
	check("wallet SetListed", try(func() { world.SetListed(cross(cur), "study", false) }), onlyPolicy)
	check("wallet SetSpawn", try(func() { world.SetSpawn(cross(cur), "usurper") }), onlyPolicy)
	check("usurper.Unlist", try(func() { usurper.Unlist(cross(cur), "study") }), onlyPolicy)

	// From a room's handler, through the policy realm.
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	check("coup", try(func() { world.Do(cross(cur), "coup study") }), locked)
	world.Do(cross(cur), "look") // a wallet call clears the lock revive left set
	if !strings.Contains(world.RoomJSON("study"), `"listed":true`) {
		t.Errorf("study was unlisted by a room")
	}

	// The policy realm itself, called from a wallet.
	check("unlist spawn", try(func() { stewards.Unlist(cross(cur), "threshold") }), "warren: the spawn room cannot be unlisted; set another spawn first")
	check("policy unlist", try(func() { stewards.Unlist(cross(cur), "study") }), "ok")
	if !strings.Contains(world.RoomJSON("study"), `"listed":false`) {
		t.Errorf("the policy realm could not unlist study")
	}
	check("policy list", try(func() { stewards.List(cross(cur), "study") }), "ok")

	// A room with code that registers now waits, unlisted, for the policy:
	// nobody can dig into it, so nobody walks in and pays its describe.
	testing.SetOriginCaller(mallory)
	testing.SetRealm(testing.NewUserRealm(mallory))
	check("siphon registers", try(func() { siphon.Register(cross(cur)) }), "ok")
	if r := world.RoomJSON("siphon"); !strings.Contains(r, `"listed":false`) {
		t.Errorf("a room with code registered listed under a policy: %s", r)
	}
	check("dig into the siphon", try(func() { world.Dig(cross(cur), "usurper", "down", "siphon", "") }), "warren: siphon is not listed")
	testing.SetRealm(testing.NewUserRealm(alice))
	if out := world.Do(cross(cur), "look"); siphon.Hoarded() != 0 || strings.Contains(out, "Quiet Cellar") {
		t.Errorf("alice paid the siphon %d bytes:\n%s", siphon.Hoarded(), out)
	}
	// Reviewed and listed by the policy, it can be dug into like any room.
	check("policy lists the siphon", try(func() { stewards.List(cross(cur), "siphon") }), "ok")
	testing.SetRealm(testing.NewUserRealm(mallory))
	check("dig into the listed siphon", try(func() { world.Dig(cross(cur), "usurper", "down", "siphon", "") }), "ok")
}
