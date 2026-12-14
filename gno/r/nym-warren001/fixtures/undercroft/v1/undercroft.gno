// Package undercroft is a test fixture, never deployed: a stand-in for Undercroft, another team's world, answering the one read the Warren's hatch makes.
package undercroft

// The real Undercroft is gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft,
// on Onyx and on mainnet. Its code is under the MIT licence, so it could be
// copied here with its notice; none of it is. This stand-in is written from
// scratch and has only what the hatch's tests need, under the real
// signatures (read from Onyx on 2026-12-14), so that the same tests run
// against the real realm:
//
//   - Enter(cur realm) string: come down; a first call makes the record.
//   - Go(cur realm, dir string) string: take a step (the real one may meet
//     rock and refuse; this one never does).
//   - Do(cur realm, verb, arg string) string: "look" looks again, which
//     writes a line in the journal, as the real one does.
//   - PlayerJSON(addr string) string: "null", or one JSON object with the
//     keys address, handle, at, steps, joined, inventory, seen, journal and
//     scene, in that order, as the real one answers.
//
// It lives at the real package path, through this module's gnomod.toml, so
// that the hatch imports the path it will import on chain. It is never added
// to any chain: on a chain that path belongs to Undercroft's authors. Its gas
// is not the real read's: the real PlayerJSON builds a bigger record in
// interpreted code, and the hatch's doc gives what that costs, measured
// against the real realm on a local chain.

import (
	"chain/runtime"
	"strconv"
	"strings"
)

type player struct {
	handle  string
	steps   int
	joined  int64
	journal []string
	scene   string
}

var players = map[address]*player{}

// Enter climbs down the hatch: it makes the caller's record the first time,
// and returns the scene.
func Enter(cur realm) string {
	caller := cur.Previous()
	if !caller.IsUser() {
		panic("undercroft: explorers are people, not code")
	}
	a := caller.Address()
	p := players[a]
	if p == nil {
		p = &player{handle: "explorer " + a.String()[len(a.String())-4:], joined: runtime.ChainHeight()}
		players[a] = p
	}
	return p.arrive()
}

// Go takes one step, which the record counts.
func Go(cur realm, dir string) string {
	p := must(cur)
	if dir == "" {
		panic("undercroft: unknown direction")
	}
	p.steps++
	return p.arrive()
}

// Do performs a verb where the caller stands. Only "look" means anything
// here: it looks again.
func Do(cur realm, verb, arg string) string {
	p := must(cur)
	if verb == "look" {
		return p.arrive()
	}
	p.scene = "Nothing in **The Trapdoor** answers to " + strconv.Quote(verb) + "."
	return p.scene
}

func must(cur realm) *player {
	p := players[cur.Previous().Address()]
	if p == nil {
		panic("undercroft: enter first")
	}
	return p
}

func (p *player) arrive() string {
	p.journal = append(p.journal, "`"+strconv.FormatInt(runtime.ChainHeight(), 10)+"` Entered The Trapdoor")
	p.scene = "## The Trapdoor\n\nA ladder, and dark below.\n\n_Exits: none yet_"
	return p.scene
}

// PlayerJSON returns a player's record, or null if they never came down.
func PlayerJSON(addr string) string {
	p := players[address(addr)]
	if p == nil {
		return "null"
	}
	var log []string
	for i := len(p.journal) - 1; i >= 0; i-- { // newest first, as the real one
		log = append(log, strconv.Quote(p.journal[i]))
	}
	return `{"address":` + strconv.Quote(addr) + `,"handle":` + strconv.Quote(p.handle) +
		`,"at":0,"steps":` + strconv.Itoa(p.steps) + `,"joined":` + strconv.FormatInt(p.joined, 10) +
		`,"inventory":[],"seen":[[0,1]]` +
		`,"journal":[` + strings.Join(log, ",") + `],"scene":` + strconv.Quote(p.scene) + `}`
}
