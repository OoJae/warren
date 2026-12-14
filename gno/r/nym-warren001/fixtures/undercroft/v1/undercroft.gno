// Package undercroft is a test fixture, never deployed: a stand-in for Undercroft, another team's world, answering the one read the Warren's hatch makes.
package undercroft

// The real Undercroft is gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft,
// on Onyx and on mainnet. Its code is under the MIT licence, so it could be
// copied here with its notice; none of it is. This stand-in is written from
// scratch and has only what the hatch's tests need: a way in (Enter), a way
// to grow a record (Walk), and PlayerJSON, which answers in the same shape as
// the real one ("null", or one JSON object with the keys address, handle,
// at, steps, joined, inventory, seen, journal and scene, in that order).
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
}

var players = map[address]*player{}

// Enter records the caller as having come down, as entering Undercroft does.
func Enter(cur realm, handle string) {
	a := cur.Previous().Address()
	if players[a] != nil {
		return
	}
	players[a] = &player{handle: handle, joined: runtime.ChainHeight(),
		journal: []string{"You climb down through the trapdoor."}}
}

// Walk takes a step and writes a line in the caller's journal, so tests can
// grow a record.
func Walk(cur realm, note string) {
	p := players[cur.Previous().Address()]
	if p == nil {
		panic("undercroft: enter first")
	}
	p.steps++
	p.journal = append(p.journal, note)
}

// PlayerJSON returns a player's record, or null if they never came down.
func PlayerJSON(addr string) string {
	p := players[address(addr)]
	if p == nil {
		return "null"
	}
	var log []string
	for _, l := range p.journal {
		log = append(log, strconv.Quote(l))
	}
	return `{"address":` + strconv.Quote(addr) + `,"handle":` + strconv.Quote(p.handle) +
		`,"at":1,"steps":` + strconv.Itoa(p.steps) + `,"joined":` + strconv.FormatInt(p.joined, 10) +
		`,"inventory":[{"id":"lantern","n":1,"name":"lantern","glyph":"*","room":1}],"seen":[[1,1]]` +
		`,"journal":[` + strings.Join(log, ",") + `],"scene":""}`
}
