// Package window is a test fixture, never deployed: a realm other than the world whose page shows a live Warren room through p/nym-warren001/window.
package window

// It is the README's snippet with a room chosen by the page's path:
// /r/nym-warren001/fixtures/window/v1 shows the Commons, and
// /r/nym-warren001/fixtures/window/v1:<slug> any room.

import (
	"chain/markdown"

	win "gno.land/p/nym-warren001/window/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Byte classes for markdown.MatchCharsetN: a slug is [a-z0-9-], starting
// with a letter or a digit.
const (
	digitLo uint64 = 0x03ff000000000000
	dashLo  uint64 = 1 << 45
	lowerHi uint64 = 0x07fffffe00000000
)

func Render(path string) string {
	slug := path
	if slug == "" {
		slug = "commons"
	}
	svg := ""
	if markdown.MatchCharsetN(slug, digitLo, lowerHi, digitLo|dashLo, lowerHi, 1, 24) {
		svg = world.SceneSVG(slug) // the room as it is in this block
	}
	if svg == "" {
		return "# A window on the Warren\n\nNo such room.\n"
	}
	return "# A window on the Warren\n\n" + win.Link("The room "+slug+", live", svg, "/r/nym-warren001/world/v1:ghost/"+slug) + "\n"
}
