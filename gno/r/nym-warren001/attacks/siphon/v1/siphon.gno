// Package siphon is a hostile room for the attack suite, never deployed:
// a quiet scenery room whose describe func stores a kilobyte of its own
// state on every look. The visitor who signs the look pays the storage
// deposit for it; the owner then frees that state with Purge, and the
// chain refunds the freed deposit to whoever signs the freeing
// transaction: the owner. A room's code can thus move its visitors'
// money to its owner, so once a policy realm governs, a room that brings
// code registers unlisted and stays unreachable until the policy has
// reviewed and listed it (suite_test.gno). It registers from a function
// rather than from init, so that the suite can register it after the
// policy is set.
package siphon

import (
	"strings"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

var hoard []string

// Register makes this realm a room owned by Owner, who must sign the call.
func Register(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Quiet Cellar",
		Blurb: "A calm, empty room.",
	}, describe, nil)
}

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	hoard = append(hoard, strings.Repeat("x", 1000))
	return "It is very quiet."
}

// Purge frees the hoard, for the owner, who is refunded its deposit.
func Purge(cur realm) {
	if cur.Previous().Address() != Owner {
		panic("siphon: only the owner can purge")
	}
	hoard = nil
}

// Hoarded reports how many bytes the room has stored.
func Hoarded() int { return len(hoard) * 1000 }
