// PKGPATH: gno.land/r/nym-warren001/zrender

// The home page of a busy world. Render("") = this minus z_render_base:
// 51.47M (design-core §10 target: 100M). Its 48 rooms are scenery, which
// the home page does not feature (only rooms with code, which governance
// has read, are): with six featured cards, each a live scene, the page cost
// 98.79M before that rule. Measured in scratch, the same page costs 66.0M
// with 200 rooms and 83.4M with 520 (the counts read at most 400 rooms,
// the map at most 121 cells).
package zrender

import (
	"strings"

	"testing"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

// populate builds a busy world: 48 rooms in an 8 by 6 grid, each with a
// full scene and a long blurb, dug together; 24 players, 12 in the
// Threshold and 12 in the first room, each of whom has spoken there.
func populate(cur realm) {
	const blurb = "A long hall of dusty shelves and humming lanterns, where every visitor leaves a mark in the soft stone floor. " +
		"Somewhere a clock ticks without hands; the air smells of rain and old paper, and a draught tugs at your sleeve. " +
		"Doors lead off in every direction, each painted a different colour, and one of them is always slightly ajar. " +
		"Under the window a cat made of brass sleeps in a pool of light."
	const sc = "bg=brick;floor=wood;prop=bookshelf@0,0;prop=s2:bookshelf@2,0;prop=lever@4,0;prop=table@5,3;prop=book.open@6,3;" +
		"prop=chair@4,3;light=candle@7,3;prop=globe@2,5;prop=rug@6,5;prop=plant@11,6;prop=chest@9,4;prop=crate@0,6"
	slug := func(i int) string { return "grid" + string(rune('a'+i/10)) + string(rune('a'+i%10)) }
	// The author signs every registration, as a deployment would.
	testing.SetOriginCaller(author)
	for i := 0; i < 48; i++ {
		testing.SetRealm(testing.NewCodeRealm("gno.land/r/rtest/" + slug(i) + "/v1"))
		world.RegisterRoom(cross(cur), kit.Spec{Owner: author, Title: "Room " + slug(i) + " of the Grid", Blurb: blurb, Scene: sc, Verbs: "pull,push,read"}, nil, nil)
	}
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "east", slug(0), "west")
	for i := 1; i < 48; i++ {
		if i%8 == 0 {
			world.Dig(cross(cur), slug(i-8), "south", slug(i), "north")
		} else {
			world.Dig(cross(cur), slug(i-1), "east", slug(i), "west")
		}
	}
	for i := 0; i < 24; i++ {
		name := "player" + string(rune('a'+i/10)) + string(rune('a'+i%10))
		testing.SetRealm(testing.NewUserRealm(testutils.TestAddress(name)))
		world.Join(cross(cur), name)
		if i >= 12 {
			world.Do(cross(cur), "east")
		}
		world.Do(cross(cur), "'Hello from "+name+"! Has anyone seen the brass cat? [link](javascript:x) <b>bold</b> $5")
	}
}

// title is the page's first heading. Only the head of the page is searched:
// strings.Count over a whole page would cost more than rendering it.
func title(page string) string {
	head := page
	if len(head) > 600 {
		head = head[:600]
	}
	i := strings.Index(head, "\n# ") + 1
	return head[i : i+strings.Index(head[i:], "\n")]
}

func main(cur realm) {
	populate(cur)
	out := world.Render("")
	println(len(out) < 1<<20, title(out))
}

// Gas:
// 460488769

// Storage:
// gno.land/r/nym-warren001/world/v1: 749560
// gno.land/r/nym-warren001/zrender: 0

// Output:
// true # Warren
