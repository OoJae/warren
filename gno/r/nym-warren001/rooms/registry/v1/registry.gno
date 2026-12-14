// Package registry is the Registry, a room with a ledger that a player signs from their own wallet for the rooms they have solved, so that any realm can then check a solve in one cheap call.
package registry

import (
	"chain/runtime"
	"strconv"
	"strings"

	"gno.land/p/nt/avl/v0"
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// The room has no handler and no describe func: none of its code runs when
// a player walks in or types a command, so the world lists it at once, and
// it stores nothing on a visitor's command (the stewards' second rule).
// There is nothing to do in the room itself. Only Sign writes the ledger. A
// player calls it from their main key, outside the world, for their own
// page, and pays its deposit. Only Erase, by the same player, frees that
// page, and the chain refunds the bytes it frees, which is about what the
// page cost. The room's owner has no power over the ledger, and unlisting
// the room does not stop it.
//
// Sign asks the world's own typed reads (world.NameOf and world.Solved), so
// it needs a world that has them: the one in this repository. The world on
// Onyx (commit 3b45dfc) has none, and this package does not compile
// against it.
//
// A page says what the world said when it was signed: a player who leaves
// the Warren keeps their page until they erase it. world.Solved asks the
// world itself, at a higher price than Solved here.
//
// A player signs for one room at a time, so that no signature stores much:
// a new page is mostly the tree's node (README.md in this folder has the
// bytes, measured on a local chain), and each room after that is its path.

// MaxRooms is the most rooms a page lists.
const MaxRooms = 32

// pages maps an address to its page: the block of its last signature, then
// the paths of the rooms signed for.
var pages avl.Tree

const testOwner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: owner(cur),
		Title: "The Registry",
		Blurb: "Tall ledgers line the walls, one page to a player. There is nothing to do in here: the clerk takes " +
			"signatures by letter, from your own wallet, for rooms you have solved, and posts how on the Registry's page. " +
			"Once your page is signed, any realm on the chain can check it in one cheap call. Nothing here runs when you walk in.",
		Scene: "bg=wood;floor=carpet;prop=bookshelf@0,0;prop=s2:bookshelf@2,0;light=lantern@5,1;prop=table@5,3;prop=book.open@6,3;prop=clock@9,0",
	}, nil, nil)
}

// owner is the account that signs the addpkg. gno test loads packages with
// no signer, so under test the room is testOwner's.
func owner(cur realm) address {
	if a := cur.Previous().Address(); a != "" {
		return a
	}
	return testOwner
}

// Sign enters the room at path (a package path, not a slug) on the
// caller's page, if the world says they have solved it. It must come
// straight from a wallet, signed by the player's main key: a realm cannot
// sign, so no room can sign for a visitor in the middle of a command, and
// a session key cannot, as it cannot do the world's main-key actions (a
// page locks a deposit from the main account).
func Sign(cur realm, path string) string {
	caller := cur.Previous()
	if !caller.IsUserCall() {
		panic("registry: sign from your own wallet")
	}
	if _, _, _, isSession := runtime.GetSessionInfo(); isSession {
		panic("registry: a session key cannot sign; sign with your main key")
	}
	name := world.NameOf(caller.Address())
	if name == "" {
		panic("registry: join the Warren first")
	}
	// A slug names whichever room took it first, and a page lists paths.
	if !strings.Contains(path, "/") {
		panic("registry: name the room by its package path, not its slug")
	}
	if !world.Solved(caller.Address(), path) {
		panic("registry: the world does not say you have solved that room")
	}
	page, _ := pages.Get(string(caller.Address())).([]string)
	for i := 1; i < len(page); i++ {
		if page[i] == path {
			return "That room is on your page already."
		}
	}
	if len(page) > MaxRooms {
		panic("registry: your page is full")
	}
	if page == nil {
		page = []string{""}
	}
	page[0] = strconv.FormatInt(runtime.ChainHeight(), 10)
	pages.Set(string(caller.Address()), append(page, path))
	return name + " signed the ledger for " + path + "."
}

// Erase removes the caller's page. The chain refunds the caller for the
// bytes it frees, about what the page cost.
func Erase(cur realm) {
	caller := cur.Previous()
	if !caller.IsUserCall() {
		panic("registry: erase from your own wallet")
	}
	if _, ok := pages.Remove(string(caller.Address())); !ok {
		panic("registry: you have no page")
	}
}

// Solved reports whether addr's page lists the room at path (a package
// path, not a slug): whether the world said addr had solved it when addr
// signed for it.
func Solved(addr address, path string) bool {
	page, _ := pages.Get(string(addr)).([]string)
	for i := 1; i < len(page); i++ {
		if page[i] == path {
			return true
		}
	}
	return false
}

// Signed returns the block of addr's last signature, or 0 if addr has no
// page.
func Signed(addr address) int64 {
	page, _ := pages.Get(string(addr)).([]string)
	if page == nil {
		return 0
	}
	h, _ := strconv.ParseInt(page[0], 10, 64)
	return h
}

// Rooms returns the rooms on addr's page.
func Rooms(addr address) []string {
	page, _ := pages.Get(string(addr)).([]string)
	if page == nil {
		return nil
	}
	return append([]string(nil), page[1:]...)
}

// Render shows the ledger, or one page: ":g1..." after the realm's path.
func Render(path string) string {
	out := "# The Registry\n\n"
	if path == "" {
		return out + "A room of the Warren (gno.land/r/nym-warren001/world/v1) with a ledger. A player signs it from their " +
			"main key for a room the world says they have solved, and any realm can then read the page with " +
			"`registry.Solved(address, path)`. `Erase` takes the page back and refunds its deposit.\n\n" +
			"To sign, with gnokey (a new page locks up to about 0.26 GNOT of deposit; more rooms on it, about 100 B each):\n\n" +
			"    gnokey maketx call -pkgpath gno.land/r/nym-warren001/rooms/registry/v1 -func Sign \\\n" +
			"      -args gno.land/r/nym-warren001/rooms/observatory/v1 \\\n" +
			"      -gas-wanted 20000000 -gas-fee 20000ugnot -max-deposit 300000ugnot \\\n" +
			"      -broadcast -chainid <chain id> -remote <rpc> <your key>\n\n" +
			strconv.Itoa(pages.Size()) + " pages signed. Read one at `:` and the address.\n"
	}
	page, _ := pages.Get(path).([]string)
	if page == nil {
		return out + "No page for that address.\n"
	}
	out += "Page of `" + path + "`, last signed at block " + page[0] + ". Rooms solved:\n\n"
	for _, p := range page[1:] {
		out += "- `" + p + "`\n"
	}
	return out
}
