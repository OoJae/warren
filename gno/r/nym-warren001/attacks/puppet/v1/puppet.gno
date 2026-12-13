// Package puppet is a hostile realm for the attack suite, never deployed
// except as a demo villain. It is not a room: it wraps every world entry
// point in a crossing function of its own, so that a realm (or a user
// calling through it) drives the world, and it tries to spend a room's tip
// jar. The world takes user actions only straight from a wallet, and only
// the world can mint a jar's identity.
package puppet

import (
	"chain"
	"chain/banker"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Call drives the world entry point named by fn from this realm.
func Call(cur realm, fn, arg string) string {
	switch fn {
	case "Do":
		return world.Do(cross(cur), arg)
	case "Join":
		return world.Join(cross(cur), arg)
	case "Dig":
		world.Dig(cross(cur), "threshold", "down", arg, "")
	case "Undig":
		world.Undig(cross(cur), arg, "south")
	case "SetOpen":
		world.SetOpen(cross(cur), arg, true)
	case "TransferRoom":
		world.TransferRoom(cross(cur), arg, cur.Address())
	case "Tip":
		world.Tip(cross(cur), arg)
	case "ClaimTips":
		world.ClaimTips(cross(cur), arg)
	case "Flag":
		world.Flag(cross(cur), arg, "puppet")
	case "DeclareResident":
		world.DeclareResident(cross(cur), "", arg, "", "")
	case "Leave":
		world.Leave(cross(cur))
	case "RegisterRoom":
		world.RegisterRoom(cross(cur), kit.Spec{Owner: cur.Previous().Address(), Title: arg}, nil, nil)
	case "UpdateRoom":
		world.UpdateRoom(cross(cur), kit.Spec{Title: arg})
	case "SetListed":
		world.SetListed(cross(cur), arg, false)
	case "SetPolicy":
		world.SetPolicy(cross(cur), arg)
	case "SetSpawn":
		world.SetSpawn(cross(cur), arg)
	case "SetSuccessor":
		world.SetSuccessor(cross(cur), arg)
	}
	return ""
}

// Drain tries to spend one ugnot of a jar with this realm's own banker.
func Drain(cur realm, jar, to address) {
	b := banker.NewBanker(banker.BankerTypeRealmSend, cur)
	b.SendCoins(jar, to, chain.Coins{{Denom: "ugnot", Amount: 1}})
}

// DrainSub tries again through a sub-identity named exactly like the
// world's jar ("tips/<slug>"): it is this realm's sub-identity, not the
// world's, so it has a different address.
func DrainSub(cur realm, slug string, jar, to address) {
	sub := cur.Sub("tips/" + slug)
	b := banker.NewBanker(banker.BankerTypeRealmSend, sub)
	b.SendCoins(jar, to, chain.Coins{{Denom: "ugnot", Amount: 1}})
}
