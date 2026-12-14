// Package stargazers is a test fixture, never deployed: another project's realm that admits only players who have charted their star in the Warren, the way an outside team would gate on a Warren solve.
package stargazers

import (
	"gno.land/p/nt/avl/v0"
	"gno.land/r/nym-warren001/passport/v1"
	"gno.land/r/nym-warren001/rooms/registry/v1"
)

// observatory is the room that ends the Star Chart quest. A room is named
// by its package path, which nobody else can deploy to; a slug is only a
// label.
const observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"

// members maps a member's address to how they got in: "world" or
// "registry".
var members avl.Tree

// Enter admits the caller if the world says they have solved the
// Observatory, asked through passport/v1 at the time of the call.
func Enter(cur realm) string {
	addr := cur.Previous().Address()
	p := passport.Read(addr)
	if !p.Solved(observatory) {
		panic("stargazers: chart your star in the Warren's Observatory first")
	}
	members.Set(string(addr), "world")
	return "Welcome, " + p.Name() + "."
}

// EnterSigned admits the caller if their page in the Warren's Registry
// says they had solved the Observatory when they signed it: a cheaper
// read, which the player must have signed first.
func EnterSigned(cur realm) string {
	addr := cur.Previous().Address()
	if !registry.Solved(addr, observatory) {
		panic("stargazers: sign the Warren's Registry after charting your star")
	}
	members.Set(string(addr), "registry")
	return "Welcome."
}

// IsMember reports whether addr has been admitted.
func IsMember(addr address) bool { return members.Has(string(addr)) }
