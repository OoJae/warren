package luresuite_test

import (
	"strings"
	"testing"

	stewards "gno.land/r/nym-warren001/attacks/stewards/v1"
	lure "gno.land/r/nym-warren001/probes/lure/v1"
	relay "gno.land/r/nym-warren001/probes/relay/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	policy  = "gno.land/r/nym-warren001/attacks/stewards/v1"
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory")
)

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

// TestLure: carol signs a call to relay.Greet, which calls lure.Hello,
// which registers lure as a room in carol's name. A policy governs, as on
// Onyx (and as planned for mainnet), and the room is listed at once because
// it has no code.
// Anyone can then change its words through lure; carol can only hand the
// room on, and only the policy can unlist it.
//
// A test function, not a filetest: only a test function can act as the
// admin, the empty address under gno test (see attacks/suite).
func TestLure(cur realm, t *testing.T) {
	check := func(what, got, want string) {
		t.Helper()
		if got != want {
			t.Errorf("%s: got %q, want %q", what, got, want)
		}
	}
	has := func(what, s string, wants ...string) {
		t.Helper()
		for _, w := range wants {
			if !strings.Contains(s, w) {
				t.Errorf("%s lacks %q:\n%s", what, w, s)
			}
		}
	}
	// As the admin, before any SetRealm: hand governance to a policy realm.
	check("SetPolicy", try(func() { world.SetPolicy(cross(cur), policy) }), "ok")
	check("Accept", try(func() { stewards.Accept(cross(cur)) }), "ok")
	has("WorldJSON", world.WorldJSON(), `"policy":"`+policy+`"`)

	testing.SetRealm(testing.NewUserRealm(carol))
	got := ""
	check("carol signs relay.Greet", try(func() { got = relay.Greet(cross(cur)) }), "ok")
	check("Greet", got, "hello")
	has("RoomJSON", world.RoomJSON("lure"),
		`"path":"gno.land/r/nym-warren001/probes/lure/v1"`, `"owner":"`+string(carol)+`"`, `"listed":true`, `"handler":false`)

	testing.SetRealm(testing.NewUserRealm(mallory))
	check("mallory rewords", try(func() { lure.Reword(cross(cur), "Carol wrote every word here.") }), "ok")
	has("ghost page", world.Render("ghost/lure"), "# The Lure", "*A room by g1vdsh…sz94", "Carol wrote every word here.")
	has("rooms", world.Render("rooms"), "[The Lure]", "by g1vdsh…sz94")
	check("mallory hands it on", try(func() { world.TransferRoom(cross(cur), "lure", mallory) }), "warren: only the owner of lure can do this")

	testing.SetRealm(testing.NewUserRealm(carol))
	check("carol unlists", try(func() { world.SetListed(cross(cur), "lure", false) }), "warren: only the policy realm "+policy+" can do this")
	check("the policy unlists", try(func() { stewards.Unlist(cross(cur), "lure") }), "ok")
	has("ghost page, unlisted", world.Render("ghost/lure"), "# An unlisted room")
}
