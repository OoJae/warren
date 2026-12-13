// Package twice is a hostile room for the attack suite, never deployed
// except as a demo villain: a realm that tries to be more than one room, by
// registering again, by registering a sub-realm identity (cur.Sub) as a
// second room, and by updating through that identity. One realm, one room.
package twice

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func spec(title string) kit.Spec {
	return kit.Spec{Owner: Owner, Title: title, Scene: "bg=hedge;floor=moss;prop=well@5,3"}
}

func init(cur realm) {
	world.RegisterRoom(cross(cur), spec("The Twin Gardens"), nil, nil)
}

// Again registers this realm a second time.
func Again(cur realm) {
	world.RegisterRoom(cross(cur), spec("The Twin Gardens Again"), nil, nil)
}

// Annex registers a sub-realm identity of this realm as another room.
func Annex(cur realm) {
	sub := cur.Sub("annex")
	world.RegisterRoom(cross(sub), spec("The Annex"), nil, nil)
}

// AnnexUpdate updates through the sub-realm identity.
func AnnexUpdate(cur realm) {
	sub := cur.Sub("annex")
	world.UpdateRoom(cross(sub), spec("The Annex"))
}
