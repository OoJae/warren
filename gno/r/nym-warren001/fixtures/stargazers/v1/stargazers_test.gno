// An outside realm gating on a Warren solve: alice plays the Star Chart to
// the end and is admitted; bob stops after the library and is not; a
// stranger is not. The same through the passport, which asks for the
// chart, and then the registry's way in, which wants a signed page.
// The test is a package of its own (stargazers_test): it digs the
// Threshold's exits as the world's admin first.
package stargazers_test

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	"gno.land/p/nym-warren001/templates/v1"
	"gno.land/r/nym-warren001/fixtures/stargazers/v1"
	"gno.land/r/nym-warren001/rooms/registry/v1"
	world "gno.land/r/nym-warren001/world/v1"

	_ "gno.land/r/nym-warren001/rooms/library/v1"
	_ "gno.land/r/nym-warren001/rooms/observatory/v1"
	_ "gno.land/r/nym-warren001/rooms/tinker/v1"
)

const (
	library     = "gno.land/r/nym-warren001/rooms/library/v1"
	observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"
)

const quest = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig library west threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig tinker east threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig library up observatory down

alice> @join alice
alice> e
alice> answer star
  You receive the silver feather.
alice> w
alice> w
alice> pull lever
alice> assemble lens
  You receive the brass lens.
alice> e
alice> e
alice> u
  == The Observatory ==
alice> dial {alice} on telescope
  You receive the star chart.
  The Star Chart is yours, and the quest is done.

bob> @join bob
bob> e
bob> answer star
  You receive the silver feather.
`

func TestStargazers(cur realm, t *testing.T) {
	// The admin (the empty address under gno test, before the first
	// SetRealm) digs the Threshold's exits.
	world.Dig(cross(cur), "threshold", "east", "library", "")
	world.Dig(cross(cur), "threshold", "west", "tinker", "")
	script := strings.ReplaceAll(quest, "{alice}", templates.Code(observatory, kittest.Addr("alice"), 4))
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
	alice, bob, carol := kittest.Addr("alice"), kittest.Addr("bob"), kittest.Addr("carol")
	// Through the world's typed read: the world is asked at the time of the
	// call.
	if _, no := enter(cur, bob, "world"); !strings.Contains(no, "chart your star") || stargazers.IsMember(bob) {
		t.Errorf("bob, who only solved the library, gets in: %q", no)
	}
	if _, no := enter(cur, carol, "world"); !strings.Contains(no, "chart your star") {
		t.Errorf("a stranger gets in: %q", no)
	}
	if out, no := enter(cur, alice, "world"); out != "Welcome, alice." || !stargazers.IsMember(alice) {
		t.Errorf("alice, who charted her star, is refused: %q %q", out, no)
	}

	// Through the passport: the chart she holds.
	for _, who := range []address{bob, carol} {
		if _, no := enter(cur, who, "chart"); !strings.Contains(no, "bring the star chart") {
			t.Errorf("%s gets in without a chart: %q", who, no)
		}
	}
	if out, no := enter(cur, alice, "chart"); out != "Welcome, alice." {
		t.Errorf("alice, who holds the chart, is refused: %q %q", out, no)
	}

	// Through the registry: only a signed page counts.
	if _, no := enter(cur, bob, "registry"); !strings.Contains(no, "sign the Warren's Registry") {
		t.Errorf("bob gets in without a page: %q", no)
	}
	testing.SetRealm(testing.NewUserRealm(bob))
	registry.Sign(cross(cur), library)
	if _, no := enter(cur, bob, "registry"); no == "" || stargazers.IsMember(bob) {
		t.Errorf("bob's page lists the library only, and he gets in")
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	registry.Sign(cross(cur), observatory)
	if out, no := enter(cur, alice, "registry"); out != "Welcome." {
		t.Errorf("alice's signed page is refused: %q", no)
	}
}

// enter calls Enter, EnterWithChart or EnterSigned (way "world", "chart"
// or "registry") as who, and returns its answer or its refusal. It is a
// function of its own, not a closure in the test: with SetRealm called
// inside a closure, the call that followed did not see who as its caller
// (gno v1.8.1).
func enter(cur realm, who address, way string) (string, string) {
	testing.SetRealm(testing.NewUserRealm(who))
	out := ""
	e := revive(func() {
		switch way {
		case "world":
			out = stargazers.Enter(cross(cur))
		case "chart":
			out = stargazers.EnterWithChart(cross(cur))
		default:
			out = stargazers.EnterSigned(cross(cur))
		}
	})
	if e != nil {
		return "", e.(string)
	}
	return out, ""
}
