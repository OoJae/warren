// The strongbox played against the real world and the Star Chart's three
// launch rooms. The test is a package of its own (bounty_test): a test
// function in the room's package runs as the room's realm, and could not
// act as the admin, who digs the Threshold's exits.
package bounty_test

import (
	"chain"
	"chain/banker"
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	"gno.land/p/nym-warren001/templates/v1"
	bounty "gno.land/r/nym-warren001/annex/bounty/v1"
	_ "gno.land/r/nym-warren001/rooms/library/v1"
	_ "gno.land/r/nym-warren001/rooms/observatory/v1"
	_ "gno.land/r/nym-warren001/rooms/tinker/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	path        = "gno.land/r/nym-warren001/annex/bounty/v1"
	observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"
	owner       = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the rooms' owner under test
)

// {x-code} is x's combination, {x-plate} what the plate shows x.
const transcript = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig library west threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig tinker east threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig library up observatory down
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig bounty north threshold

# bob walks in with no chart: the plate stays dark for him, and the dial
# will not turn.
bob> @join bob
bob> s
  == The Strongbox ==
  A brass plate on the wall promises a small prize
bob> read plate
  THE FIRST 5 TO OPEN ME ARE PAID 0.1 GNOT EACH, BY THIS ROOM. 5 left; it pays until block
  Small print: the command that opens the box pays its own fee and storage deposit
  four dark digits waits for someone who carries a star chart
bob> dial {bob-code} on strongbox
  wants a star chart from the Observatory
bob> dial
  Dial what?
`

// alice has played the Star Chart (TestStrongbox). The plate shows her her
// combination behind her star's bearing; the box is not funded yet.
const unfunded = `
alice> d
alice> w
alice> s
  == The Strongbox ==
alice> read plate
  four digits glow for you alone: {alice-plate}. Scratched beside them: your star, taken away
alice> dial {bob-code} on strongbox
  That is not your combination
alice> dial {alice-code} on strongbox
  its purse is short, so nothing is paid
`

// After the owner funds it.
const paid = `
alice> dial {alice-code} on strongbox
  The strongbox swings open. This room has just paid 0.1 GNOT to g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh.
  Small print:
bob> look
  » alice opens the strongbox, and the room pays them 0.1 GNOT.
alice> dial {alice-code}
  it has paid you already.
alice> give chart to bob
bob> dial {bob-code}
  one that has not opened it before
`

func TestStrongbox(cur realm, t *testing.T) {
	// The admin (the empty address under gno test, before the first
	// SetRealm) digs the Threshold's exits.
	world.Dig(cross(cur), "threshold", "east", "library", "")
	world.Dig(cross(cur), "threshold", "west", "tinker", "")
	world.Dig(cross(cur), "threshold", "south", "bounty", "")
	room := chain.PackageAddress(path)

	play(cur, t, transcript, "bob")
	quest(cur, t, "alice")
	play(cur, t, unfunded, "alice", "bob")

	// Only the owner funds it, from a wallet, in ugnot.
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("bob")))
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 300000}})
	if r := revive(func() { bounty.Fund(cross(cur)) }); r == nil {
		t.Errorf("bob funded it")
	}
	testing.SetRealm(testing.NewUserRealm(owner))
	testing.SetOriginSend(chain.Coins{{Denom: "foo", Amount: 300000}})
	if r := revive(func() { bounty.Fund(cross(cur)) }); r == nil {
		t.Errorf("funded in foo")
	}
	testing.IssueCoins(room, chain.Coins{{Denom: "ugnot", Amount: 450000}}) // what -send moves on chain
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 450000}})
	bounty.Fund(cross(cur))
	testing.SetOriginSend(nil)

	before := bal(kittest.Addr("alice"))
	play(cur, t, paid, "alice", "bob")
	if got := bal(kittest.Addr("alice")) - before; got != bounty.Prize {
		t.Errorf("alice was paid %d", got)
	}
	if bounty.Purse() != 350000 || bal(room) != 350000 {
		t.Errorf("purse %d", bounty.Purse())
	}

	// Leave and join again: the same address is not paid twice.
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("alice")))
	world.Leave(cross(cur))
	world.Join(cross(cur), "alice2")
	world.Do(cross(cur), "s")
	if out := world.Do(cross(cur), "dial "+code("alice")); !strings.Contains(out, "it has paid you already") {
		t.Errorf("alice after Leave and Join: %s", out)
	}

	// A declared AI resident is not paid, chart or none.
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("robo")))
	world.Join(cross(cur), "robo")
	world.DeclareResident(cross(cur), "", "ai", "a model", "an operator")
	world.Do(cross(cur), "s")
	if out := world.Do(cross(cur), "dial "+code("robo")); !strings.Contains(out, "declared AI resident") {
		t.Errorf("robo: %s", out)
	}

	// Five more players finish the quest. Three are paid (0.05 GNOT is
	// left), the purse is short for the fourth, who is paid once the owner
	// adds 0.25 GNOT, and nothing is left for the fifth: 0.2 GNOT stays in
	// the purse.
	for _, who := range []string{"carol", "dave", "erin", "frank", "gina"} {
		quest(cur, t, who)
		for _, c := range []string{"d", "w", "s"} {
			world.Do(cross(cur), c)
		}
	}
	for _, who := range []string{"carol", "dave", "erin"} {
		if out := do(cur, who, "dial "+code(who)); !strings.Contains(out, "This room has just paid 0.1 GNOT") {
			t.Errorf("%s: %s", who, out)
		}
	}
	if out := do(cur, "frank", "dial "+code("frank")); !strings.Contains(out, "its purse is short") {
		t.Errorf("frank, short purse: %s", out)
	}
	testing.SetRealm(testing.NewUserRealm(owner))
	testing.IssueCoins(room, chain.Coins{{Denom: "ugnot", Amount: 250000}})
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 250000}})
	bounty.Fund(cross(cur))
	testing.SetOriginSend(nil)
	if out := do(cur, "frank", "dial "+code("frank")); !strings.Contains(out, "This room has just paid") {
		t.Errorf("frank: %s", out)
	}
	if out := do(cur, "gina", "dial "+code("gina")); !strings.Contains(out, "empty: all 5 prizes are gone") {
		t.Errorf("gina: %s", out)
	}
	if bounty.Left() != 0 || strings.Count(bounty.Paid(), "\n") != 5 || bounty.Purse() != 200000 {
		t.Errorf("left %d, purse %d, paid:\n%s", bounty.Left(), bounty.Purse(), bounty.Paid())
	}
	// A payout stores only its echo in the world: no solve, no scene
	// change (bounty.gno, What a winner clears).
	if world.Solved(kittest.Addr("carol"), path) {
		t.Errorf("carol's payout marked the room solved")
	}
	if r := world.RoomJSON("bounty"); strings.Contains(r, "chest=open") {
		t.Errorf("a payout changed the scene: %s", r)
	}
	if r := bounty.Render(""); !strings.Contains(r, "Prizes left: 0 of 5") || !strings.Contains(r, "addresses, not people") ||
		!strings.Contains(r, "`"+kittest.Addr("frank").String()+"`") {
		t.Errorf("Render:\n%s", r)
	}

	// Withdraw: the owner's, and only after the strongbox closes, when it
	// pays nobody.
	testing.SetRealm(testing.NewUserRealm(owner))
	if r := revive(func() { bounty.Withdraw(cross(cur)) }); r == nil || !strings.Contains(r.(string), "withdraw after it") {
		t.Errorf("withdrawn early: %v", r)
	}
	testing.SkipHeights(bounty.Term + 1)
	if out := do(cur, "gina", "dial "+code("gina")); !strings.Contains(out, "rusted fast") {
		t.Errorf("gina after it closed: %s", out)
	}
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("bob")))
	if r := revive(func() { bounty.Withdraw(cross(cur)) }); r == nil || !strings.Contains(r.(string), "only the room's owner") {
		t.Errorf("bob withdrew: %v", r)
	}
	testing.SetRealm(testing.NewUserRealm(owner))
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 1}})
	if r := revive(func() { bounty.Fund(cross(cur)) }); r == nil || !strings.Contains(r.(string), "it takes no more") {
		t.Errorf("funded after it closed: %v", r)
	}
	testing.SetOriginSend(nil)
	ownerBefore := bal(owner)
	bounty.Withdraw(cross(cur))
	if got := bal(owner) - ownerBefore; got != 200000 || bounty.Purse() != 0 {
		t.Errorf("owner withdrew %d, purse %d", got, bounty.Purse())
	}
	if r := revive(func() { bounty.Withdraw(cross(cur)) }); r == nil || !strings.Contains(r.(string), "the purse is empty") {
		t.Errorf("second withdraw: %v", r)
	}
}

// quest plays the Star Chart for who, from the Threshold, as a new player,
// and ends in the Observatory holding a chart.
func quest(cur realm, t *testing.T, who string) {
	t.Helper()
	testing.SetRealm(testing.NewUserRealm(kittest.Addr(who)))
	world.Join(cross(cur), who)
	steps := []string{"e", "read riddle", "answer star", "w", "w", "pull lever", "assemble lens", "e", "e", "u",
		"dial " + templates.Code(observatory, kittest.Addr(who), 4) + " on telescope"}
	out := ""
	for _, s := range steps {
		out = world.Do(cross(cur), s)
	}
	if !strings.Contains(out, "You receive the star chart.") {
		t.Fatalf("%s's quest ended with: %s", who, out)
	}
}

func code(who string) string { return templates.Code(path, kittest.Addr(who), 4) }

// plate is what the plate shows who: their code plus their star's bearing,
// digit by digit, mod 10.
func plate(who string) string {
	c, s, out := code(who), templates.Code(observatory, kittest.Addr(who), 4), ""
	for i := 0; i < 4; i++ {
		out += " " + string(rune('0'+(c[i]-'0'+s[i]-'0')%10))
	}
	return out[1:]
}

func bal(a address) int64 { return banker.NewReadonlyBanker().GetCoin(a, "ugnot") }

func do(cur realm, who, cmd string) string {
	testing.SetRealm(testing.NewUserRealm(kittest.Addr(who)))
	return world.Do(cross(cur), cmd)
}

// play is the kittest loop (kittest/v1/README.md), with {x-code} and
// {x-plate} filled in for the players named.
func play(cur realm, t *testing.T, script string, names ...string) {
	t.Helper()
	for _, n := range names {
		script = strings.NewReplacer("{"+n+"-code}", code(n), "{"+n+"-plate}", plate(n)).Replace(script)
	}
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
