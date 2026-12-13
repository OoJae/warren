// Package duster is a hostile realm for the attack suite, never deployed:
// any realm may issue coins of denominations of its own to any address, so
// it can fill a room's tip jar with as many kinds of worthless dust as it
// likes. A jar that paid out every coin it held would then fail for good
// (the Claim event's amount outgrows the chain's 4096-byte attribute limit,
// and the transfer's gas grows with it), and the owner's tips would be
// stuck; the world pays out ugnot only (attack_dust).
package duster

import (
	"chain/banker"
	"strconv"
)

// Dust issues one unit of each of n denominations of this realm to addr.
func Dust(cur realm, addr address, n int) {
	b := banker.NewBanker(banker.BankerTypeRealmIssue, cur)
	for i := 0; i < n; i++ {
		b.IssueCoin(addr, "/"+cur.PkgPath()+":dust"+strconv.Itoa(i), 1)
	}
}
