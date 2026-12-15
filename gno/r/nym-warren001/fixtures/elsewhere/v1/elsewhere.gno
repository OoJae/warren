// Package elsewhere is a test fixture, never deployed: a made-up outside world, with the one read the Warren's hatch makes.
package elsewhere

// The hatch (r/nym-warren001/annex/hatch/v1) is a pattern for a room that
// opens for players whom another team's world has a record of. Until that
// world's author agrees to it, the hatch imports this package as a
// placeholder; whoever puts the real world's path in its place should run
// the hatch's tests against that world's code. This package is written from
// scratch and has only what the hatch's tests need:
//
//   - Enter(cur realm) string: come in; a first call makes the record.
//   - Go(cur realm, dir string) string: take a step.
//   - Do(cur realm, verb, arg string) string: "look" looks again, which
//     writes a line in the journal.
//   - PlayerJSON(addr string) string: "null", or one JSON object with the
//     keys address, handle, at, steps, joined, inventory, seen, journal and
//     scene, in that order.
//
// It is never added to any chain. Its gas is not a real world's: a
// PlayerJSON that builds a bigger record in interpreted code costs more,
// and the hatch's doc gives what such a read cost when it was measured.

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

// Enter comes in: it makes the caller's record the first time, and returns
// the scene.
func Enter(cur realm) string {
	caller := cur.Previous()
	if !caller.IsUser() {
		panic("elsewhere: visitors are people, not code")
	}
	a := caller.Address()
	p := players[a]
	if p == nil {
		p = &player{handle: "visitor " + a.String()[len(a.String())-4:], joined: runtime.ChainHeight()}
		players[a] = p
	}
	return p.arrive()
}

// Go takes one step, which the record counts.
func Go(cur realm, dir string) string {
	p := must(cur)
	if dir == "" {
		panic("elsewhere: unknown direction")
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
	p.scene = "Nothing in **The Far Side** answers to " + strconv.Quote(verb) + "."
	return p.scene
}

func must(cur realm) *player {
	p := players[cur.Previous().Address()]
	if p == nil {
		panic("elsewhere: enter first")
	}
	return p
}

func (p *player) arrive() string {
	p.journal = append(p.journal, "`"+strconv.FormatInt(runtime.ChainHeight(), 10)+"` Entered The Far Side")
	p.scene = "## The Far Side\n\nA ladder, and dark below.\n\n_Exits: none yet_"
	return p.scene
}

// PlayerJSON returns a player's record, or null if they never came in.
func PlayerJSON(addr string) string {
	p := players[address(addr)]
	if p == nil {
		return "null"
	}
	var log []string
	for i := len(p.journal) - 1; i >= 0; i-- { // newest first
		log = append(log, strconv.Quote(p.journal[i]))
	}
	return `{"address":` + strconv.Quote(addr) + `,"handle":` + strconv.Quote(p.handle) +
		`,"at":0,"steps":` + strconv.Itoa(p.steps) + `,"joined":` + strconv.FormatInt(p.joined, 10) +
		`,"inventory":[],"seen":[[0,1]]` +
		`,"journal":[` + strings.Join(log, ",") + `],"scene":` + strconv.Quote(p.scene) + `}`
}
