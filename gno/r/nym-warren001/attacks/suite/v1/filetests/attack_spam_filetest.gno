// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 spam): a room replies over every limit of the room contract:
// too many lines, grants, flag changes and scene changes (each aborts the
// command), a 100 kB line, a flag value, item note and item name one byte
// over (cut or refused), a kind and a flag key that are not words, control
// characters inside a line, and a describe func that returns ten lines.
// Nothing over a limit is stored.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/attacks/spam/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob     = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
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
	world.Dig(cross(cur), "threshold", "south", "spam", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	for _, v := range []string{"lines", "grants", "flags", "scene", "wide", "note", "name", "kind", "key"} {
		println(v+":", try(func() { world.Do(cross(cur), v) }))
	}
	long := world.Do(cross(cur), "long")
	println("long:", len(long), strings.Count(long, "ab"))
	println("newline:", world.Do(cross(cur), "newline"))
	println(world.Do(cross(cur), "look"))
	p := world.PlayerJSON("alice")
	println(strings.Contains(p, `"inventory":[]`), strings.Contains(world.RoomJSON("spam"), `"state":""`))
}

// Output:
// lines: warren: room spam: too many lines
// grants: warren: room spam: too many grants
// flags: warren: room spam: too many flag changes
// scene: warren: room spam: too many scene changes
// wide: warren: room spam: bad flag "note=vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv..."
// note: warren: room spam: bad item note
// name: warren: room spam: bad item name "ggggggggggggggggggggggggggggggggg"
// kind: warren: room spam: bad item kind "Gold Coin"
// key: warren: room spam: bad flag "Key==1"
// long: 280 140
// newline: first secondthird
// == The Shouting Hall ==
// Everyone talks at once.
// one
// two
// three
// four
// five
// six
// seven
// eight
// Exits: north
// true true
