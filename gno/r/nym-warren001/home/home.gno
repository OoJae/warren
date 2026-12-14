// Package home is Warren's front page: what this shared world of rooms is, the
// room newcomers arrive in and the map around it as they are now, and where to
// play it, read its code and check it.
package home

import (
	"chain/markdown"
	"strings"

	world "gno.land/r/nym-warren001/world/v1"
)

// gnoweb shows this realm on the namespace page, /u/nym-warren001, and at
// /r/nym-warren001/home. A package cannot be replaced at its path, so the
// page is written to stay true with nobody tending it. (These notes are kept
// out of the package documentation, which gnoweb prints as the realm's
// card.)
//
//   - The realm keeps no state, takes no coins and exports only Render. It
//     calls the world's reads (WorldJSON, RoomJSON, SceneSVG, MapSVG), which
//     are plain functions: no room's code runs to draw this page.
//   - Whatever can change is read from the world while the page is drawn: the
//     spawn, who governs, a successor, the counts and both pictures. What is
//     written here by hand describes code at paths that cannot change, or
//     points at the repository.
//   - No word a builder or a player wrote is put into the page as text. Their
//     words (room titles on the map, player names in the room) reach it only
//     inside the two pictures, which the world's own packages draw and
//     escape, and each picture is one data: URI made by svgURI, a copy of
//     the world's. Of the world's JSON the page shows a slug, two realm
//     paths and four numbers, each only when it is made of the bytes such a
//     value is made of; the spawn's path is passed back to the world's
//     reads and not shown.
//   - The page stays within maxPage bytes however the world grows: a picture
//     that does not fit is left out, with a link to where it can be seen
//     (see page for which gives way).

const (
	// gnoweb paths, without a domain, so that the links hold on any host.
	realms   = "/r/nym-warren001"
	packages = "/p/nym-warren001"
	w        = realms + "/world/v1"
	kit      = packages + "/kit/v1"

	// query is how a client names one of the world's reads.
	query = "gno.land" + w + "."

	repo = "https://github.com/OoJae/warren"

	// maxPage bounds the page, in bytes. The world's own front page carries
	// a picture for every featured room and is several times this size,
	// which tools that read a page for a language model give up on.
	maxPage = 32000

	// Character classes for markdown.MatchCharsetN, as in the world: lo
	// bit i stands for byte i (0-63), hi bit i for byte 64+i.
	printLo uint64 = 0xffffffff00000000 // ' ' .. '?'
	printHi uint64 = 0x7fffffffffffffff // '@' .. '~'
	digitLo uint64 = 0x03ff000000000000 // '0' .. '9'
	lowerHi uint64 = 0x07fffffe00000000 // 'a' .. 'z'
	dashLo  uint64 = 1 << 45            // '-'
	dotLo   uint64 = 1 << 46            // '.'
	slashLo uint64 = 1 << 47            // '/'
	underHi uint64 = 1 << 31            // '_'
)

const intro = "Warren is a shared world in text and pixel art, made of rooms. " +
	"A builder adds a room by deploying a realm, which registers itself with the world realm and can hand it a crossing function. " +
	"The world stores that function and calls it when a player types a command in the room: " +
	"the room's code runs as the room's own realm inside the player's transaction, " +
	"and the world applies nothing from the reply until it has checked the reply against its own records.\n\n"

// One line for each package, linked to its source. Each line says what the
// code at that path is, which cannot change.
const contents = "## Packages\n\n" +
	"- [r/nym-warren001/world/v1](" + w + "$source): the world. It keeps the players, the rooms and the items, takes every command, calls a room's code and checks the reply.\n" +
	"- [r/nym-warren001/stewards/v1](" + realms + "/stewards/v1$source): a council of stewards, a set number of whom must agree before a room with code is listed, the spawn moves or governance changes hands.\n" +
	"- [r/nym-warren001/rooms/commons/v1](" + realms + "/rooms/commons/v1$source): the Commons, a room with a Warden who answers questions, a noticeboard and a fountain.\n" +
	"- [r/nym-warren001/rooms/library/v1](" + realms + "/rooms/library/v1$source): the Lamplit Library, where a riddle earns a silver feather and an atlas shows each reader a bearing of their own.\n" +
	"- [r/nym-warren001/rooms/tinker/v1](" + realms + "/rooms/tinker/v1$source): the Tinker's Workshop, which makes a brass lens only with a feather that the library's realm minted.\n" +
	"- [r/nym-warren001/rooms/observatory/v1](" + realms + "/rooms/observatory/v1$source): the Observatory, where a player with a lens from the tinker's realm dials their own bearing and is given a star chart.\n" +
	"- [r/nym-warren001/rooms/portalhall/v1](" + realms + "/rooms/portalhall/v1$source): the Portal Hall, the room from which builders dig a way into rooms of their own.\n" +
	"- [p/nym-warren001/kit/v1](" + kit + "$source): the contract between the world and a room: `Spec`, `Ctx`, `Reply`, `Check` and `Validate`.\n" +
	"- [p/nym-warren001/grammar/v1](" + packages + "/grammar/v1$source): the command parser, which the world and the rooms share.\n" +
	"- [p/nym-warren001/scene/v1](" + packages + "/scene/v1$source): the scene a room describes itself with, and its drawing as pixel art.\n" +
	"- [p/nym-warren001/templates/v1](" + packages + "/templates/v1$source): ready-made room behaviour: `Door`, `ItemGate`, `Container`, `Riddle`, `Dialogue` and `Lock`.\n" +
	"- [p/nym-warren001/mapsvg/v1](" + packages + "/mapsvg/v1$source): the drawing of the map and of a player's journey.\n" +
	"- [p/nym-warren001/kittest/v1](" + packages + "/kittest/v1$source): transcript tests for the authors of rooms.\n" +
	"- [r/nym-warren001/home](" + realms + "/home$source): this page. It keeps nothing and only reads the world.\n\n"

// Render is the page. It takes no path: every path gets the same page, and
// nothing of the path is written back.
func Render(_ string) string {
	wj := world.WorldJSON()
	spawn := field(wj, "spawn")
	return page(wj, world.RoomJSON(spawn), world.SceneSVG(spawn), world.MapSVG())
}

// page is the page drawn from what the world's reads returned: wj from
// WorldJSON, room from RoomJSON of the spawn, scene from SceneSVG of the
// spawn and chart from MapSVG. Apart from Render, only the tests call it.
func page(wj, room, scene, chart string) string {
	// The spawn's slug names its ghost page. RoomJSON opens with the path
	// (256 bytes at most) and the slug, so the head of it is enough.
	if len(room) > 400 {
		room = room[:400]
	}
	slug := field(room, "slug")
	if !markdown.MatchCharsetN(slug, digitLo, lowerHi, digitLo|dashLo, lowerHi, 1, 64) {
		slug = ""
	}

	top := "# Warren\n\n" + intro
	if to := realmLink(field(wj, "successor")); to != "" {
		top += "> [!NOTE] This world has moved\n> Play on in " + to +
			". What follows is the world it replaced, which keeps its records and takes no more commands.\n\n"
	}
	top += "## Play\n\n"
	if slug != "" {
		top += "- [Walk in as a ghost](" + w + ":ghost/" + slug + "): look around and walk from room to room, with no wallet.\n"
	}
	top += "- [The world's page](" + w + "): how to join with one transaction, play and build a room.\n\n"

	governor := realmLink(field(wj, "policy"))
	if governor == "" {
		governor = "the world's admin key, until a policy realm accepts governance"
	}
	example := slug
	if example == "" {
		example = "threshold"
	}
	rest := contents +
		"## For a reviewer\n\n" +
		"- The world calls a room's stored function in `callRoom` in [world.gno](" + w + "$source&file=world.gno), as `r.handle(cross(cur), ...)`, " +
		"with a lock set so that the room cannot call back into the world.\n" +
		"- The reply is checked there before any of it is applied: `Validate` in [kit.gno](" + kit + "$source&file=kit.gno) judges it " +
		"against the world's own list of the room's exits and of the items the player named.\n" +
		"- A caller is known by the call stack, never by an argument: `user` in world.gno takes the player from `cur.Previous()` and requires a call made directly by a wallet, " +
		"and `Check` in kit.gno makes a room refuse a caller that is not a Warren world.\n" +
		"- Listing a room with code, moving the spawn and naming a successor belong to " + governor +
		". The world's [changelog](" + w + ":changelog) lists the latest of these acts.\n" +
		"- The attack suite is in the repository, under [gno/r/nym-warren001/attacks](" + repo + "/tree/HEAD/gno/r/nym-warren001/attacks): " +
		"hostile rooms, and tests that play each one against the world and assert the exact refusal.\n" +
		"- [REVIEW.md](" + repo + "/blob/HEAD/REVIEW.md) in [the repository](" + repo + ") is written for a review of this code.\n\n" +
		"## For agents\n\n" +
		"- The world's own page is large, because it carries its pictures inline. Read the world through its JSON reads instead: a `vm/qeval` query of each expression below.\n" +
		"- `" + query + "WorldJSON()` is the world at a glance: the spawn, who governs, the counts and the block height.\n" +
		"- `" + query + "RoomJSON(\"" + example + "\")` is a room, by slug or path: its title, owner, exits, who is there and what was said. " +
		"`" + query + "PlayerJSON(\"name\")` is a player, by name or address: where they are and what they carry.\n"

	// The live line under the pictures: digits only, or nothing.
	live := ""
	rooms, players, items, height := number(wj, "rooms"), number(wj, "players"), number(wj, "items"), number(wj, "height")
	if rooms != "" && players != "" && items != "" && height != "" {
		live = "At block " + height + " the world holds " + plural(rooms, "room", "rooms") + ", " +
			plural(players, "player", "players") + " and " + plural(items, "item", "items") + ".\n\n"
	}

	// The two pictures, each only if the page has room for it. Both do not
	// always fit: the launch's spawn, the Commons, is some 24 KB as a data:
	// URI and the launch's map some 9 KB, and each grows, the room with the
	// players in it and the map with the rooms. The map is drawn first, as
	// it is on no other page but the world's own, and the room's picture is
	// also on its ghost page, which a note links to when it is left out.
	// Where both are drawn, the room comes first.
	seen := "[the world's page](" + w + ")"
	if slug != "" {
		seen = "[its ghost page](" + w + ":ghost/" + slug + ")"
	}
	noScene := "*The picture of the room newcomers arrive in is left out, to keep this page small. It is on " + seen + ".*\n\n"
	const noMap = "*The map is left out, to keep this page small. It is on [the world's page](" + w + ").*\n\n"
	shown, drawn := noScene, noMap
	fixed := len(top) + len(live) + len(rest)
	if s := picture("The map around the room newcomers arrive in, as it is now", chart, maxPage-fixed-len(noScene)); s != "" {
		drawn = s + "*The map around the room newcomers arrive in, as this page loads. Each tile is a room; pips show who is there.*\n\n"
	}
	if s := picture("The room newcomers arrive in, as it is now", scene, maxPage-fixed-len(drawn)); s != "" {
		shown = s + "*The room newcomers arrive in, drawn from the world's records as this page loads, with whoever is there.*\n\n"
	}
	return top + shown + drawn + live + rest
}

// picture is a markdown image of an SVG, in a paragraph of its own, or ""
// if there is no SVG or the image and its caption would not fit in room
// bytes. alt is a constant of this file.
func picture(alt, svg string, room int) string {
	const caption = 160 // more than either caption's length
	// An encoded SVG is never shorter than the SVG: no need to encode one
	// that is already too long.
	if svg == "" || len(svg)+caption > room {
		return ""
	}
	s := "![" + alt + "](" + svgURI(svg) + ")\n\n"
	if len(s)+caption > room {
		return ""
	}
	return s
}

// realmLink shows a realm path from the world's JSON as a link to its page,
// "[`r/x/y/v1`](/r/x/y/v1)", or is "" for anything that is not a path under
// gno.land/r/ made of a-z, 0-9 and - . / _ alone. Those bytes mean nothing
// to markdown inside a code span or to a link's destination, so the value
// needs no escaping; a value with any other byte is not shown at all.
func realmLink(path string) string {
	const lo, hi = digitLo | dashLo | dotLo | slashLo, lowerHi | underHi
	if len(path) <= len("gno.land/r/") || !strings.HasPrefix(path, "gno.land/r/") || !markdown.MatchCharsetN(path, lo, hi, lo, hi, 1, 256) {
		return ""
	}
	p := path[len("gno.land"):]
	return "[`" + p[1:] + "`](" + p + ")"
}

// field reads a string value of one of the world's JSON objects: the bytes
// between `"key":"` and the next quote. The world writes a path, a slug or
// an address with no escapes, and a value that did hold one would stop at
// its backslash and then fail the check its caller makes.
func field(json, key string) string {
	k := `"` + key + `":"`
	i := strings.Index(json, k)
	if i < 0 {
		return ""
	}
	v := json[i+len(k):]
	j := strings.IndexByte(v, '"')
	if j < 0 {
		return ""
	}
	return v[:j]
}

// number reads an integer value of the same object as its digits: "" if the
// key is missing or its value is not 1 to 18 digits.
func number(json, key string) string {
	k := `"` + key + `":`
	i := strings.Index(json, k)
	if i < 0 {
		return ""
	}
	v := json[i+len(k):]
	j := 0
	for j < len(v) && j < 19 && v[j] >= '0' && v[j] <= '9' {
		j++
	}
	if j == 0 || j == 19 {
		return ""
	}
	return v[:j]
}

// plural is "1 room" or "3 rooms".
func plural(n, one, many string) string {
	if n == "1" {
		return "1 " + one
	}
	return n + " " + many
}

// svgURI turns an SVG into a data: URI that gnoweb shows as an image. It is
// the world's svgURI (world/v1, render.gno), which that realm does not
// export, copied statement for statement so that a picture here is the same
// bytes as on the world's own page; the tests hold the two together.
//
// markdown.PercentEncodeURL, a native, does the encoding, except for '#'
// and '%', which it leaves as they are and which a data: URI must not hold
// ('#' would end it). Those two are found with markdown.MatchCharsetN,
// galloping over clean stretches and bisecting a dirty one, and written as
// %23 and %25. Bytes outside printable ASCII stop the probe as well: their
// whole run is copied as it is, and PercentEncodeURL encodes it.
func svgURI(svg string) string {
	// Printable ASCII but for '#' and '%', which a data: URI must encode
	// and markdown.PercentEncodeURL leaves alone.
	const uriLo uint64 = printLo &^ (1<<'#' | 1<<'%')
	n := len(svg)
	out, chunk := "", ""
	i, start, step := 0, 0, 64
	for i < n {
		hi := i + step
		if hi > n {
			hi = n
		}
		if markdown.MatchCharsetN(svg[i:hi], uriLo, printHi, uriLo, printHi, 0, hi-i) {
			i = hi
			step += step
			continue
		}
		for hi-i > 1 {
			m := (i + hi) / 2
			if markdown.MatchCharsetN(svg[i:m], uriLo, printHi, uriLo, printHi, 0, m-i) {
				i = m
			} else {
				hi = m
			}
		}
		switch svg[i] {
		case '#':
			chunk += svg[start:i] + "%23"
			i++
		case '%':
			chunk += svg[start:i] + "%25"
			i++
		default:
			j := i + 1
			for j < n && svg[j] >= 0x80 {
				j++
			}
			chunk += svg[start:j]
			i = j
		}
		start, step = i, 64
		// Concatenation copies; flushing in chunks keeps it linear.
		if len(chunk) > 2048 {
			out += chunk
			chunk = ""
		}
	}
	return "data:image/svg+xml;charset=utf-8," + markdown.PercentEncodeURL(out+chunk+svg[start:])
}
