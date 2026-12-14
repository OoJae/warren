// Package relay is a review probe (REVIEW.md, Limits), never deployed: a
// realm whose function a wallet signs, and which calls probes/lure on the
// way. The world still names the signer as the room's owner.
package relay

import lure "gno.land/r/nym-warren001/probes/lure/v1"

// Greet greets, through lure.
func Greet(cur realm) string {
	return lure.Hello(cross(cur))
}
