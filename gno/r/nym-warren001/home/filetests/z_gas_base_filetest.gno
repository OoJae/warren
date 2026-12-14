// PKGPATH: gno.land/r/nym-warren001/zhome

// The world of z_render_filetest.gno, without a Render: the baseline of
// z_gas_render_filetest.gno. gno test -v prints the gas of each filetest,
// and Render costs the difference: 32,190,174 with gno v1.8.1 (39,978,849
// less 7,788,675). There is no Gas: golden, because the count moves by a
// unit or so with what other packages the same gno test worker ran first.
package zhome

import (
	"testing"

	"gno.land/p/nt/testutils/v0"
	home "gno.land/r/nym-warren001/home"
	_ "gno.land/r/nym-warren001/rooms/commons/v1"
	_ "gno.land/r/nym-warren001/rooms/library/v1"
	_ "gno.land/r/nym-warren001/rooms/observatory/v1"
	_ "gno.land/r/nym-warren001/rooms/portalhall/v1"
	_ "gno.land/r/nym-warren001/rooms/tinker/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// author owns the launch rooms under gno test.
const author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

var _ = home.Render

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "north", "commons", "south")
	world.Dig(cross(cur), "commons", "east", "library", "west")
	world.Dig(cross(cur), "commons", "west", "tinker", "east")
	world.Dig(cross(cur), "commons", "north", "portalhall", "south")
	world.Dig(cross(cur), "library", "up", "observatory", "down")
	testing.SetRealm(testing.NewUserRealm(testutils.TestAddress("mira")))
	world.Join(cross(cur), "mira")
	println(len(""))
}

// Output:
// 0
