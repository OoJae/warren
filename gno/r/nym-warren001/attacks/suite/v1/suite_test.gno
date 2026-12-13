package suite_test

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kit/v1"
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

// TestSuccession: the world hands over to a successor (world/v2), and stands
// still. Only the world that accepted the succession can take a room's code
// (Handover), and the room then answers it as it answered this world; a
// player's progress, room by room, is in PlayerJSON for it to carry on.
// Once a successor has accepted, nothing that changes the world works:
// commands answer where the Warren has gone, and Join, building and
// flagging refuse; what belongs to accounts (Leave, ownership) and
// governance still work. It runs last: nothing can play after it.
func TestSuccession(cur realm, t *testing.T) {
	const (
		v2    = "gno.land/r/nym-warren001/world/v2"
		study = "gno.land/r/nym-warren001/fixtures/study/v1"
		moved = "warren: the Warren has moved to " + v2
	)
	w := world.WorldJSON()
	if !strings.Contains(w, `"policy":"`+policy+`"`) || !strings.Contains(w, `"successor":""`) {
		t.Skip("TestPolicyRealm did not leave the attack suite's stewards governing")
	}
	check := func(what, got, want string) {
		t.Helper()
		if !strings.HasPrefix(got, want) {
			t.Errorf("%s: got %q, want %q", what, got, want)
		}
	}
	// alice solves the study first: her progress there is what a
	// successor must not hand out again.
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Do(cross(cur), "n")
	world.Do(cross(cur), "e")
	world.Do(cross(cur), "read book")
	if out := world.Do(cross(cur), "answer shadow"); !strings.Contains(out, "silver feather") {
		t.Fatalf("answer:\n%s", out)
	}
	p := world.PlayerJSON("alice")
	for _, want := range []string{
		`"progress":[{"room":"gno.land/r/nym-warren001/world/v1","visits":`,
		`{"room":"gno.land/r/nym-warren001/attacks/usurper/v1","visits":1,"solved":false,"flags":[]}`,
		`{"room":"` + study + `","visits":1,"solved":true,"flags":["riddle-book=`,
	} {
		if !strings.Contains(p, want) {
			t.Errorf("PlayerJSON lacks %s:\n%s", want, p)
		}
	}

	check("handover before the succession", try(func() { testing.SetRealm(testing.NewCodeRealm(v2)); world.Handover(cross(cur), "study") }),
		"warren: only the successor world can take a room's code")
	testing.SetRealm(testing.NewUserRealm(mallory))
	check("offer", try(func() { stewards.Succeed(cross(cur), v2) }), "ok")
	testing.SetRealm(testing.NewCodeRealm(v2))
	check("accept", try(func() { world.AcceptSuccessor(cross(cur)) }), "ok")
	check("offer again", try(func() { stewards.Succeed(cross(cur), "gno.land/r/nym-warren001/world/v3") }), "warren: the successor is already set")

	// Handover: only to the successor.
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/nym-warren001/world/v3"))
	check("another world", try(func() { world.Handover(cross(cur), "study") }), "warren: only the successor world can take a room's code")
	testing.SetRealm(testing.NewUserRealm(mallory))
	check("a wallet", try(func() { world.Handover(cross(cur), "study") }), "warren: only the successor world can take a room's code")
	testing.SetRealm(testing.NewCodeRealm(v2))
	check("no such room", try(func() { world.Handover(cross(cur), "nowhere") }), `warren: no room "nowhere"`)
	var describe world.DescribeFn
	var handle world.VerbFn
	check("handover", try(func() { describe, handle = world.Handover(cross(cur), "study") }), "ok")
	if describe == nil || handle == nil {
		t.Fatalf("the study's code was not handed over")
	}
	if d, h := world.Handover(cross(cur), "threshold"); d != nil || h != nil {
		t.Errorf("the Threshold has code")
	}
	// The study answers the successor, as itself (kit.Check accepts a
	// world under kit.WorldPrefix).
	ctx := kit.Ctx{World: v2, Room: study, Actor: alice, Name: "alice", Verb: "read", Args: []string{"book"}}
	var rep kit.Reply
	check("the study answers v2", try(func() { rep = handle(cross(cur), ctx) }), "ok")
	if len(rep.Lines) == 0 || !strings.Contains(rep.Lines[0], "I follow you all day") {
		t.Errorf("the study's reply to v2: %v", rep.Lines)
	}
	ctx.Verb, ctx.Args = "look", nil
	text := ""
	check("the study describes for v2", try(func() { text = describe(cross(cur), ctx) }), "ok")
	if !strings.Contains(text, "brass lever") {
		t.Errorf("the study's describe for v2: %q", text)
	}
	ctx.World = "gno.land/r/nym-warren001/world/v1" // a ctx that lies about its caller
	check("a lying ctx", try(func() { handle(cross(cur), ctx) }), "kit: ctx.World")

	// The world stands still.
	testing.SetRealm(testing.NewUserRealm(alice))
	before := world.PlayerJSON("alice")
	check("Do", world.Do(cross(cur), "look"), "The Warren has moved to "+v2+": play on there.")
	if world.PlayerJSON("alice") != before {
		t.Errorf("a command changed alice:\n%s\n%s", before, world.PlayerJSON("alice"))
	}
	check("Flag", try(func() { world.Flag(cross(cur), "usurper", "") }), moved)
	check("DeclareResident", try(func() { world.DeclareResident(cross(cur), "", "bot", "", "") }), moved)
	testing.SetRealm(testing.NewUserRealm(address("g1w3jhxapjta047h6lta047h6lta047h6lfs7s6j")))
	check("Join", try(func() { world.Join(cross(cur), "latecomer") }), moved+": join there")
	testing.SetRealm(testing.NewUserRealm(author))
	check("Dig", try(func() { world.Dig(cross(cur), "study", "up", "usurper", "") }), moved)
	check("Undig", try(func() { world.Undig(cross(cur), "study", "west") }), moved)
	check("SetOpen", try(func() { world.SetOpen(cross(cur), "study", true) }), moved)
	testing.SetOriginCaller(author)
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/test/late/v1"))
	check("RegisterRoom", try(func() { world.RegisterRoom(cross(cur), kit.Spec{Owner: author, Title: "Late"}, nil, nil) }), moved+": register there")
	testing.SetRealm(testing.NewCodeRealm(study))
	check("UpdateRoom", try(func() { world.UpdateRoom(cross(cur), kit.Spec{Title: "Renamed"}) }), moved)

	// What belongs to accounts, and governance, still work.
	testing.SetRealm(testing.NewUserRealm(author))
	check("TransferRoom", try(func() { world.TransferRoom(cross(cur), "study", mallory) }), "ok")
	testing.SetRealm(testing.NewUserRealm(mallory))
	check("AcceptRoom", try(func() { world.AcceptRoom(cross(cur), "study") }), "ok")
	check("policy unlist", try(func() { stewards.Unlist(cross(cur), "usurper") }), "ok")
	testing.SetRealm(testing.NewUserRealm(alice))
	check("Leave", try(func() { world.Leave(cross(cur)) }), "ok")
	if world.PlayerJSON("alice") != "null" {
		t.Errorf("alice did not leave")
	}
	if page := world.Render(""); !strings.Contains(page, "> [!NOTE] The Warren has moved\n> Play on in [gno.land/r/nym-warren001/world/v2](/r/nym-warren001/world/v2)") {
		t.Errorf("the home page does not name the successor:\n%s", page)
	}
}
