// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 re-entrancy): while the world runs a room's handler, and while
// it runs the room's describe func, the room calls back into every world
// entry point. User entry points refuse (the call is not straight from a
// wallet); code-only ones refuse (a room's code is running); governance
// refuses (only the admin, from a wallet). Nothing changes.
package zplayer

import (
	"strings"
	"testing"

	reenter "gno.land/r/nym-warren001/attacks/reenter/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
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

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "south", "reenter", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	verbs := []string{"do", "join", "dig", "undig", "open", "transfer", "tip", "claim", "flag", "resident", "leave",
		"register", "update", "listed", "policy", "spawn", "successor"}
	// From the handler. (A refused command leaves the lock set under
	// revive, a test-only artefact; the next user call clears it.)
	for _, v := range verbs {
		println("handler", v+":", try(func() { world.Do(cross(cur), "call "+v) }))
	}
	// From the describe func, on a look.
	for _, v := range verbs {
		reenter.SetMode(cross(cur), v)
		println("describe", v+":", try(func() { world.Do(cross(cur), "look") }))
	}
	reenter.SetMode(cross(cur), "")
	println(world.Do(cross(cur), "look"))
	room := world.RoomJSON("reenter")
	println(strings.Contains(room, `"title":"The Echoing Well"`), strings.Contains(room, `"open":false`), strings.Contains(room, `"exits":[{"dir":"north"`))
	w := world.WorldJSON()
	println(strings.Contains(w, `"policy":"","successor":""`), strings.Contains(w, `"players":1,"items":0`))
}

// Output:
// handler do: warren: call directly from a wallet
// handler join: warren: call directly from a wallet
// handler dig: warren: call directly from a wallet
// handler undig: warren: call directly from a wallet
// handler open: warren: call directly from a wallet
// handler transfer: warren: call directly from a wallet
// handler tip: warren: call directly from a wallet
// handler claim: warren: call directly from a wallet
// handler flag: warren: call directly from a wallet
// handler resident: warren: call directly from a wallet
// handler leave: warren: call directly from a wallet
// handler register: warren: refused while a room's code is running
// handler update: warren: refused while a room's code is running
// handler listed: warren: only the admin, from a wallet, can do this until a policy realm is set
// handler policy: warren: only the admin, from a wallet, can do this until a policy realm is set
// handler spawn: warren: only the admin, from a wallet, can do this until a policy realm is set
// handler successor: warren: only the admin, from a wallet, can do this until a policy realm is set
// describe do: warren: call directly from a wallet
// describe join: warren: call directly from a wallet
// describe dig: warren: call directly from a wallet
// describe undig: warren: call directly from a wallet
// describe open: warren: call directly from a wallet
// describe transfer: warren: call directly from a wallet
// describe tip: warren: call directly from a wallet
// describe claim: warren: call directly from a wallet
// describe flag: warren: call directly from a wallet
// describe resident: warren: call directly from a wallet
// describe leave: warren: call directly from a wallet
// describe register: warren: refused while a room's code is running
// describe update: warren: refused while a room's code is running
// describe listed: warren: only the admin, from a wallet, can do this until a policy realm is set
// describe policy: warren: only the admin, from a wallet, can do this until a policy realm is set
// describe spawn: warren: only the admin, from a wallet, can do this until a policy realm is set
// describe successor: warren: only the admin, from a wallet, can do this until a policy realm is set
// == The Echoing Well ==
// Your voice comes back changed.
// The water is very still.
// Exits: north
// true true true
// true true
