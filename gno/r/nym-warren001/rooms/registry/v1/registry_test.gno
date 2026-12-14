// The Registry played against the real world: alice walks in and finds
// nothing to do there, solves the library and signs for it from her
// wallet, solves the tinker's and signs for that, then erases her page.
// (A session key's refusal needs a real session, which gno test cannot
// fake: tools/reads/measure.mts checks it on a local chain.) The
// test is a package of its own (registry_test): it digs the Threshold's
// exits as the world's admin first.
package registry_test

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	"gno.land/r/nym-warren001/rooms/registry/v1"
	world "gno.land/r/nym-warren001/world/v1"

	_ "gno.land/r/nym-warren001/rooms/library/v1"
	_ "gno.land/r/nym-warren001/rooms/tinker/v1"
)

const (
	library = "gno.land/r/nym-warren001/rooms/library/v1"
	tinker  = "gno.land/r/nym-warren001/rooms/tinker/v1"
)

const transcript = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig library west threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig tinker east threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig registry south threshold

alice> @join alice
alice> n
  == The Registry ==
  Tall ledgers line the walls, one page to a player.
  Nothing here runs when you walk in.
  Exits: south
alice> read ledger
  "read" is not a command here.
alice> sign ledger
  "sign" is not a command here.
alice> s
alice> e
alice> answer star
  You receive the silver feather.
`

const more = `
alice> w
alice> w
alice> pull lever
alice> assemble lens
  You receive the brass lens.
`

func play(cur realm, t *testing.T, script string) {
	for _, s := range kittest.Parse(script) {
		testing.SetRealm(testing.NewUserRealm(kittest.Addr(s.Actor)))
		out := ""
		abort := revive(func() {
			switch s.Kind {
			case "join":
				out = world.Join(cross(cur), s.Command)
			case "dig":
				f := append(strings.Fields(s.Command), "")
				world.Dig(cross(cur), f[0], f[1], f[2], f[3])
			default:
				out = world.Do(cross(cur), s.Command)
			}
		})
		if diff := s.Check(out, abort); diff != "" {
			t.Fatal(diff)
		}
	}
}

// refusal runs f and returns the panic that crossed out of the registry.
func refusal(f func()) string {
	if e := revive(f); e != nil {
		return e.(string)
	}
	return ""
}

func TestRegistry(cur realm, t *testing.T) {
	// The admin (the empty address under gno test, before the first
	// SetRealm) digs the Threshold's exits.
	for _, d := range []struct{ dir, to string }{{"east", "library"}, {"west", "tinker"}, {"north", "registry"}} {
		world.Dig(cross(cur), "threshold", d.dir, d.to, "")
	}
	alice, bob := kittest.Addr("alice"), kittest.Addr("bob")

	// Scenery: no handler, no describe func, so the world listed it at once.
	room := world.RoomJSON("registry")
	for _, want := range []string{`"listed":true`, `"handler":false`, `"describe":false`} {
		if !strings.Contains(room, want) {
			t.Fatalf("RoomJSON(registry) lacks %s: %s", want, room)
		}
	}
	play(cur, t, transcript)
	if registry.Solved(alice, library) || registry.Signed(alice) != 0 {
		t.Fatalf("alice has a page she never signed")
	}

	// Only a wallet signs, only for a player, and only for a room the world
	// says the player has solved.
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/nym-warren001/fixtures/lookalike/v1"))
	if msg := refusal(func() { registry.Sign(cross(cur), library) }); msg != "registry: sign from your own wallet" {
		t.Errorf("a realm signs: %q", msg)
	}
	testing.SetRealm(testing.NewUserRealm(bob))
	if msg := refusal(func() { registry.Sign(cross(cur), library) }); msg != "registry: join the Warren first" {
		t.Errorf("a stranger signs: %q", msg)
	}
	for _, path := range []string{tinker, library + "x", library + "/", "gno.land/r/nym-warren001/rooms/library"} {
		testing.SetRealm(testing.NewUserRealm(alice))
		if msg := refusal(func() { registry.Sign(cross(cur), path) }); msg != "registry: the world does not say you have solved that room" {
			t.Errorf("Sign(%q) for a room alice has not solved: %q", path, msg)
		}
	}
	// The world would look a slug up; a page lists paths only.
	for _, slug := range []string{"library", ""} {
		testing.SetRealm(testing.NewUserRealm(alice))
		if msg := refusal(func() { registry.Sign(cross(cur), slug) }); msg != "registry: name the room by its package path, not its slug" {
			t.Errorf("Sign(%q), not a path: %q", slug, msg)
		}
	}

	testing.SetRealm(testing.NewUserRealm(alice))
	if out := registry.Sign(cross(cur), library); out != "alice signed the ledger for "+library+"." {
		t.Errorf("Sign: %q", out)
	}
	signed := registry.Signed(alice)
	if !registry.Solved(alice, library) || registry.Solved(alice, tinker) || registry.Solved(bob, library) || signed <= 0 ||
		registry.Solved(alice, "library") || strings.Join(registry.Rooms(alice), " ") != library {
		t.Errorf("alice's page: %v at %d", registry.Rooms(alice), signed)
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	if out := registry.Sign(cross(cur), library); out != "That room is on your page already." || len(registry.Rooms(alice)) != 1 {
		t.Errorf("Sign twice: %q, %v", out, registry.Rooms(alice))
	}

	// The page lists what she signed for, not what she has solved since.
	play(cur, t, more)
	if registry.Solved(alice, tinker) {
		t.Errorf("the page moved without a signature")
	}
	testing.SkipHeights(1)
	testing.SetRealm(testing.NewUserRealm(alice))
	registry.Sign(cross(cur), tinker)
	if !registry.Solved(alice, tinker) || strings.Join(registry.Rooms(alice), " ") != library+" "+tinker || registry.Signed(alice) <= signed {
		t.Errorf("alice's page after signing again: %v", registry.Rooms(alice))
	}
	rooms := registry.Rooms(alice)
	rooms[0] = tinker
	if !registry.Solved(alice, library) {
		t.Errorf("Rooms hands out the page itself")
	}
	if page := registry.Render(string(alice)); !strings.Contains(page, "- `"+tinker+"`") || !strings.Contains(registry.Render(""), "1 pages signed") {
		t.Errorf("Render: %s", page)
	}
	if page := registry.Render("<b>hi</b>"); strings.Contains(page, "<b>") {
		t.Errorf("Render echoes what it is given: %s", page)
	}

	// Erase takes the page back; the second time there is nothing to erase.
	testing.SetRealm(testing.NewUserRealm(alice))
	registry.Erase(cross(cur))
	if registry.Solved(alice, library) || registry.Signed(alice) != 0 || registry.Rooms(alice) != nil {
		t.Errorf("an erased page still answers")
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	if msg := refusal(func() { registry.Erase(cross(cur)) }); msg != "registry: you have no page" {
		t.Errorf("Erase twice: %q", msg)
	}
}
