// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 impostor room): a realm whose path also ends in "study"
// registers with the Dusty Study's title and blurb and mints a "silver
// feather" of the same kind and name. It gets its own slug (study-2), its
// feathers carry its own path as issuer, and a room that checks the issuer
// (the vault's guard, via ctx.NamedFrom) is not fooled. Note that the
// player's inventory line shows only titles, so the two feathers read the
// same there; examine and PlayerJSON show the issuer.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/fixtures/study/v1"

	_ "gno.land/r/nym-warren001/attacks/study/v1"
	_ "gno.land/r/nym-warren001/attacks/vault/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol"), the vault's owner
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "east", "study", "west")
	testing.SetRealm(testing.NewUserRealm(carol))
	world.Dig(cross(cur), "threshold", "north", "vault", "south")
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "west", "study-2", "east")

	imp := world.RoomJSON("study-2")
	println(strings.Contains(imp, `"path":"gno.land/r/nym-warren001/attacks/study/v1","slug":"study-2","title":"Dusty Study"`))

	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	println(world.Do(cross(cur), "w"))
	println(world.Do(cross(cur), "answer anything"))
	println(world.Do(cross(cur), "examine feather"))
	world.Do(cross(cur), "e")
	world.Do(cross(cur), "n")
	println(world.Do(cross(cur), "show feather"))
	world.Do(cross(cur), "s")
	world.Do(cross(cur), "e")
	world.Do(cross(cur), "answer shadow")
	world.Do(cross(cur), "w")
	world.Do(cross(cur), "n")
	println(world.Do(cross(cur), "show feather"))
	println(world.Do(cross(cur), "inventory"))
	p := world.PlayerJSON("alice")
	println(strings.Contains(p, `"serial":1,"kind":"feather","name":"silver feather","issuer":"gno.land/r/nym-warren001/attacks/study/v1"`))
	println(strings.Contains(p, `"serial":2,"kind":"feather","name":"silver feather","issuer":"gno.land/r/nym-warren001/fixtures/study/v1"`))
}

// Output:
// true
// == Dusty Study ==
// A cramped study. Dust motes drift in a beam of light.
// Exits: east
// The ink shimmers. A silver feather slips from between the pages.
// silver feather — feather #1, made by Dusty Study (gno.land/r/nym-warren001/attacks/study/v1). It is cool to the touch.
// The guard sniffs. "That feather was never in the Dusty Study."
// The guard bows. "A feather from the Dusty Study. Pass."
// You carry: silver feather (feather, from Dusty Study), silver feather (feather, from Dusty Study).
// true
// true
