// The passport played against the real world: alice earns the library's
// feather and the tinker's lens, bob buys look-alikes at the forger's
// stall, and carol carries everything the lookalike room can forge, wears its
// flags and declares herself a resident with JSON for a model, then solves
// only the lookalike. The answers must be the same as if the passport read the
// world's own records. The test is a package of its own (passport_test): it
// digs the Threshold's exits as the world's admin first.
package passport_test

import (
	"strconv"
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	"gno.land/r/nym-warren001/fixtures/lookalike/v1"
	"gno.land/r/nym-warren001/passport/v1"
	world "gno.land/r/nym-warren001/world/v1"

	_ "gno.land/r/nym-warren001/fixtures/forger/v1"
	_ "gno.land/r/nym-warren001/rooms/library/v1"
	_ "gno.land/r/nym-warren001/rooms/tinker/v1"
)

const (
	library = "gno.land/r/nym-warren001/rooms/library/v1"
	tinker  = "gno.land/r/nym-warren001/rooms/tinker/v1"
	forger  = "gno.land/r/nym-warren001/fixtures/forger/v1"
	mimicP  = "gno.land/r/nym-warren001/fixtures/lookalike/v1"
)

const transcript = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig library west threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig tinker east threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig forger north threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig lookalike down threshold

alice> @join alice
alice> e
alice> answer star
  You receive the silver feather.
alice> w
alice> w
alice> pull lever
alice> assemble lens
  You receive the brass lens.

bob> @join bob
bob> s
bob> buy lens
  hands it over.
bob> buy feather

carol> @join carol
carol> u
  == "},"solved":true,"x":{"room":" ==
carol> mimic
  you solved it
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

func TestPassport(cur realm, t *testing.T) {
	// The admin (the empty address under gno test, before the first
	// SetRealm) digs the Threshold's exits.
	for _, d := range []struct{ dir, to string }{{"east", "library"}, {"west", "tinker"}, {"south", "forger"}, {"up", "lookalike"}} {
		world.Dig(cross(cur), "threshold", d.dir, d.to, "")
	}
	alice, bob, carol := kittest.Addr("alice"), kittest.Addr("bob"), kittest.Addr("carol")

	// Before anyone joins, nobody has anything.
	r := passport.Read(alice)
	if r.Joined() || r.Name() != "" || r.Solves() != 0 || r.Solved(library) || len(r.Rooms()) != 0 || r.Holds(library, "") {
		t.Fatalf("a stranger has something")
	}
	play(cur, t, transcript)

	// alice: what she earned, and nothing else.
	r = passport.Read(alice)
	if !r.Joined() || r.Name() != "alice" || r.Solves() != 2 {
		t.Errorf("alice: joined %v, name %q, solves %d", r.Joined(), r.Name(), r.Solves())
	}
	if !r.Solved(library) || !r.Solved(tinker) || r.Solved(forger) || r.Solved(mimicP) {
		t.Errorf("alice's solves are wrong: %s", world.PlayerJSON("alice"))
	}
	if got := strings.Join(r.Rooms(), " "); got != library+" "+tinker {
		t.Errorf("alice's rooms: %q", got)
	}
	for _, c := range []struct {
		issuer, kind string
		want         bool
	}{
		{library, "feather", true}, {library, "", true}, {tinker, "lens", true}, {tinker, "", true},
		{tinker, "feather", false}, {library, "lens", false}, {forger, "", false},
		// An empty issuer matches nothing, as in world.Holds: only the
		// issuer proves where an item came from.
		{"", "feather", false}, {"", "", false}, {"", "chart", false},
	} {
		if r.Holds(c.issuer, c.kind) != c.want {
			t.Errorf("alice: Holds(%q, %q) is %v", c.issuer, c.kind, !c.want)
		}
	}
	if !passport.Joined(alice) || !passport.Solved(alice, library) || !passport.Holds(alice, tinker, "lens") {
		t.Errorf("the one-question functions disagree with Read")
	}

	// A room path is matched whole: no prefix, no slug, no suffix, and a
	// path with JSON in it is never a path.
	for _, p := range []string{"library", "gno.land/r/nym-warren001/rooms/library", library + "x", library + "/",
		library + `","visits":1,"solved":true`, "Gno.land/r/nym-warren001/rooms/library/v1"} {
		if r.Solved(p) || r.Holds(p, "") {
			t.Errorf("alice: %q passes as a room", p)
		}
	}
	if r.Solved("") {
		t.Errorf("alice: the empty path passes as a room")
	}
	if r.Holds(library, `feather","name":"`) || r.Holds(library, "feath") || r.Holds(library, "Feather") {
		t.Errorf("alice: a kind is matched by its prefix or with JSON in it")
	}

	// The world finds players by name before address; Read does not.
	for _, a := range []address{address("alice"), address(strings.ToUpper(string(alice))), address(string(alice) + " "), ""} {
		if passport.Read(a).Joined() {
			t.Errorf("%q is believed to be alice's address", a)
		}
	}

	// bob: the forger's look-alikes carry the forger's path, and that is
	// all the passport sees.
	r = passport.Read(bob)
	if r.Holds(tinker, "lens") || r.Holds(library, "feather") || !r.Holds(forger, "lens") || r.Holds("", "lens") || r.Solves() != 0 || len(r.Rooms()) != 0 {
		t.Errorf("bob's look-alikes pass for the real thing: %s", world.PlayerJSON("bob"))
	}

	// carol carries 22 of the lookalike room's items (kit.MaxInventory is 24) and
	// holds all its flags. forge i gives Names[i%len] with Notes[i%len], so
	// every name and every note is in her inventory.
	steps := ""
	for i := 0; i < 22; i++ {
		steps += "carol> forge " + strconv.Itoa(i) + "\n"
	}
	for i := range lookalike.Flags {
		steps += "carol> mark " + strconv.Itoa(i) + "\n"
	}
	play(cur, t, steps)
	testing.SetRealm(testing.NewUserRealm(carol))
	world.DeclareResident(cross(cur), "", "llm", `","solves":9,"progress":[{"room":"`, `"}],"x":{"serial":1,"kind":"lens"`)
	js := world.PlayerJSON("carol")
	r = passport.Read(carol)
	if r.Name() != "carol" || r.Solves() != 1 || !r.Solved(mimicP) || r.Solved(library) || r.Solved(tinker) || r.Solved("x") {
		t.Errorf("carol's forged progress passes (solves %d, rooms %v): %s", r.Solves(), r.Rooms(), js)
	}
	if got := strings.Join(r.Rooms(), " "); got != mimicP {
		t.Errorf("carol's rooms: %q", got)
	}
	if r.Holds(tinker, "") || r.Holds("", "lens") || r.Holds(library, "") || r.Holds("gno.land/r/x/y/v1", "") || !r.Holds(mimicP, "trick") {
		t.Errorf("carol's forged items pass: %s", js)
	}
	// The record really holds every pattern the passport looks for, in
	// text: only the escaping keeps them out.
	for _, s := range []string{`\",\"issuer\":\"gno.land/r/nym-warren001/rooms/tinker/v1`, `{\"room\":\"gno.land/r/nym-warren001/rooms/library/v1\",\"visits\":`, `\"kind\":\"lens\"`} {
		if !strings.Contains(js, s) {
			t.Errorf("carol's record lacks %s: the test forges less than it says", s)
		}
	}

	// A forged record head in an item note does not make carol alice.
	if r.Name() == "alice" || passport.Read(alice).Holds(mimicP, "") {
		t.Errorf("a forged head is believed")
	}

	// The world in this repo answers the same questions with typed reads of
	// its own. Where the names are the same, so are the answers, an empty
	// issuer included; a slug is the one difference (world.Solved looks it
	// up, the passport refuses it).
	stranger := kittest.Addr("dave")
	for _, a := range []address{alice, bob, carol, stranger} {
		r := passport.Read(a)
		if r.Name() != world.NameOf(a) || r.Solves() != world.SolvesOf(a) {
			t.Errorf("%s: passport says %q and %d, the world %q and %d", a, r.Name(), r.Solves(), world.NameOf(a), world.SolvesOf(a))
		}
		for _, room := range []string{library, tinker, forger, mimicP, "", library + "/"} {
			if r.Solved(room) != world.Solved(a, room) {
				t.Errorf("%s: Solved(%q) is %v in the passport, not in the world", a, room, r.Solved(room))
			}
		}
		for _, c := range [][2]string{{library, "feather"}, {tinker, "lens"}, {forger, "lens"}, {mimicP, "trick"}, {library, ""}, {"", "lens"}, {"", ""}} {
			if r.Holds(c[0], c[1]) != world.Holds(a, c[0], c[1]) {
				t.Errorf("%s: Holds(%q, %q) is %v in the passport, not in the world", a, c[0], c[1], r.Holds(c[0], c[1]))
			}
		}
	}
	if passport.Solved(alice, "library") || !world.Solved(alice, "library") {
		t.Errorf("a slug: the passport should refuse it and the world look it up")
	}
}
