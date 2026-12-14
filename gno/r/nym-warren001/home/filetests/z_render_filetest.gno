// PKGPATH: gno.land/r/nym-warren001/zhome

// The page on a world with the five launch rooms and one player, as gnoweb
// gets it, each picture shown as its length (render_test.gno checks the
// pictures' bytes against the world's).
//
// Under gno test the Threshold stays the spawn: the launch makes the
// Commons the spawn as the admin, and the admin here is the empty address,
// which a filetest cannot act as. The rooms are dug from the Commons
// (whose owner, under gno test, is author), not as the launch digs them
// from the Threshold, where a builder may dig only one exit.
package zhome

import (
	"strconv"
	"strings"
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

func layout(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "north", "commons", "south")
	world.Dig(cross(cur), "commons", "east", "library", "west")
	world.Dig(cross(cur), "commons", "west", "tinker", "east")
	world.Dig(cross(cur), "commons", "north", "portalhall", "south")
	world.Dig(cross(cur), "library", "up", "observatory", "down")
	testing.SetRealm(testing.NewUserRealm(testutils.TestAddress("mira")))
	world.Join(cross(cur), "mira")
}

// shown is the page with each data: URI written as its length.
func shown(page string) string {
	const open = "](data:image/svg+xml;charset=utf-8,"
	out := ""
	for {
		i := strings.Index(page, open)
		if i < 0 {
			return out + page
		}
		j := strings.IndexByte(page[i:], ')')
		out += page[:i] + "](data:image/svg+xml, " + strconv.Itoa(j-2) + " bytes)"
		page = page[i+j+1:]
	}
}

func main(cur realm) {
	layout(cur)
	page := home.Render("")
	println(len(page), "bytes")
	println(shown(page))
}

// Output:
// 14595 bytes
// # Warren
//
// Warren is a shared world in text and pixel art, made of rooms. A builder adds a room by deploying a realm, which registers itself with the world realm and can hand it a crossing function. The world stores that function and calls it when a player types a command in the room: the room's code runs as the room's own realm inside the player's transaction, and the world applies nothing from the reply until it has checked the reply against its own records.
//
// ## Play
//
// - [Walk in as a ghost](/r/nym-warren001/world/v1:ghost/threshold): look around and walk from room to room, with no wallet.
// - [The world's page](/r/nym-warren001/world/v1): how to join with one transaction, play and build a room.
//
// *The picture of the room newcomers arrive in is left out, to keep this page small. It is on [its ghost page](/r/nym-warren001/world/v1:ghost/threshold).*
//
// ![The map around the room newcomers arrive in, as it is now](data:image/svg+xml, 9344 bytes)
//
// *The map around the room newcomers arrive in, as this page loads. Each tile is a room; pips show who is there.*
//
// At block 123 the world holds 6 rooms, 1 player and 0 items.
//
// ## Packages
//
// - [r/nym-warren001/world/v1](/r/nym-warren001/world/v1$source): the world. It keeps the players, the rooms and the items, takes every command, calls a room's code and checks the reply.
// - [r/nym-warren001/stewards/v1](/r/nym-warren001/stewards/v1$source): a council of stewards, a set number of whom must agree before a room with code is listed, the spawn moves or governance changes hands.
// - [r/nym-warren001/rooms/commons/v1](/r/nym-warren001/rooms/commons/v1$source): the Commons, a room with a Warden who answers questions, a noticeboard and a fountain.
// - [r/nym-warren001/rooms/library/v1](/r/nym-warren001/rooms/library/v1$source): the Lamplit Library, where a riddle earns a silver feather and an atlas shows each reader a bearing of their own.
// - [r/nym-warren001/rooms/tinker/v1](/r/nym-warren001/rooms/tinker/v1$source): the Tinker's Workshop, which makes a brass lens only with a feather that the library's realm minted.
// - [r/nym-warren001/rooms/observatory/v1](/r/nym-warren001/rooms/observatory/v1$source): the Observatory, where a player with a lens from the tinker's realm dials their own bearing and is given a star chart.
// - [r/nym-warren001/rooms/portalhall/v1](/r/nym-warren001/rooms/portalhall/v1$source): the Portal Hall, the room from which builders dig a way into rooms of their own.
// - [p/nym-warren001/kit/v1](/p/nym-warren001/kit/v1$source): the contract between the world and a room: `Spec`, `Ctx`, `Reply`, `Check` and `Validate`.
// - [p/nym-warren001/grammar/v1](/p/nym-warren001/grammar/v1$source): the command parser, which the world and the rooms share.
// - [p/nym-warren001/scene/v1](/p/nym-warren001/scene/v1$source): the scene a room describes itself with, and its drawing as pixel art.
// - [p/nym-warren001/templates/v1](/p/nym-warren001/templates/v1$source): ready-made room behaviour: `Door`, `ItemGate`, `Container`, `Riddle`, `Dialogue` and `Lock`.
// - [p/nym-warren001/mapsvg/v1](/p/nym-warren001/mapsvg/v1$source): the drawing of the map and of a player's journey.
// - [p/nym-warren001/kittest/v1](/p/nym-warren001/kittest/v1$source): transcript tests for the authors of rooms.
// - [r/nym-warren001/home](/r/nym-warren001/home$source): this page. It keeps nothing and only reads the world.
//
// ## For a reviewer
//
// - The world calls a room's stored function in `callRoom` in [world.gno](/r/nym-warren001/world/v1$source&file=world.gno), as `r.handle(cross(cur), ...)`, with a lock set so that the room cannot call back into the world.
// - The reply is checked there before any of it is applied: `Validate` in [kit.gno](/p/nym-warren001/kit/v1$source&file=kit.gno) judges it against the world's own list of the room's exits and of the items the player named.
// - A caller is known by the call stack, never by an argument: `user` in world.gno takes the player from `cur.Previous()` and requires a call made directly by a wallet, and `Check` in kit.gno makes a room refuse a caller that is not a Warren world.
// - Listing a room with code, moving the spawn and naming a successor belong to the world's admin key, until a policy realm accepts governance. The world's [changelog](/r/nym-warren001/world/v1:changelog) lists the latest of these acts.
// - The attack suite is in the repository, under [gno/r/nym-warren001/attacks](https://github.com/OoJae/warren/tree/HEAD/gno/r/nym-warren001/attacks): hostile rooms, and tests that play each one against the world and assert the exact refusal.
// - [REVIEW.md](https://github.com/OoJae/warren/blob/HEAD/REVIEW.md) in [the repository](https://github.com/OoJae/warren) is written for a review of this code.
//
// ## For agents
//
// - The world's own page is large, because it carries its pictures inline. Read the world through its JSON reads instead: a `vm/qeval` query of each expression below.
// - `gno.land/r/nym-warren001/world/v1.WorldJSON()` is the world at a glance: the spawn, who governs, the counts and the block height.
// - `gno.land/r/nym-warren001/world/v1.RoomJSON("threshold")` is a room, by slug or path: its title, owner, exits, who is there and what was said. `gno.land/r/nym-warren001/world/v1.PlayerJSON("name")` is a player, by name or address: where they are and what they carry.
