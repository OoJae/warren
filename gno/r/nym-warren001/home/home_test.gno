package home

import (
	"strconv"
	"strings"
	"testing"
)

// Unit tests of the page and its helpers, on reads given here. The page on
// a live test world is tested from outside, in render_test.gno.

// A world as WorldJSON writes it, and the head of a room as RoomJSON does.
const (
	wjLaunched = `{"version":"v1","path":"gno.land/r/nym-warren001/world/v1","admin":"g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",` +
		`"spawn":"gno.land/r/nym-warren001/rooms/commons/v1","policy":"gno.land/r/nym-warren001/stewards/v1","successor":"",` +
		`"offeredPolicy":"","offeredSuccessor":"","rooms":6,"players":1,"items":0,"height":1842396}`
	roomCommons = `{"path":"gno.land/r/nym-warren001/rooms/commons/v1","slug":"commons","title":"The Commons","blurb":"..."}`
)

func TestField(t *testing.T) {
	for _, c := range []struct{ json, key, want string }{
		{wjLaunched, "spawn", "gno.land/r/nym-warren001/rooms/commons/v1"},
		{wjLaunched, "policy", "gno.land/r/nym-warren001/stewards/v1"},
		// "successor" is not found inside "offeredSuccessor", nor "policy"
		// inside "offeredPolicy".
		{wjLaunched, "successor", ""},
		{`{"offeredPolicy":"gno.land/r/x"}`, "policy", ""},
		{wjLaunched, "nope", ""},
		{roomCommons, "slug", "commons"},
		// An escaped value stops at its backslash.
		{`{"slug":"a\"b"}`, "slug", `a\`},
		// No closing quote.
		{`{"slug":"abc`, "slug", ""},
		// A number is not a string.
		{wjLaunched, "rooms", ""},
	} {
		if got := field(c.json, c.key); got != c.want {
			t.Errorf("field(%q, %q) = %q, want %q", c.json, c.key, got, c.want)
		}
	}
}

func TestNumber(t *testing.T) {
	for _, c := range []struct{ json, key, want string }{
		{wjLaunched, "rooms", "6"},
		{wjLaunched, "height", "1842396"},
		{wjLaunched, "items", "0"},
		{wjLaunched, "nope", ""},
		{wjLaunched, "spawn", ""}, // a string is not a number
		{`{"rooms":-1}`, "rooms", ""},
		{`{"rooms":123456789012345678}`, "rooms", "123456789012345678"},
		{`{"rooms":1234567890123456789}`, "rooms", ""}, // 19 digits
		{`{"rooms":`, "rooms", ""},
	} {
		if got := number(c.json, c.key); got != c.want {
			t.Errorf("number(%q, %q) = %q, want %q", c.json, c.key, got, c.want)
		}
	}
	if plural("1", "room", "rooms") != "1 room" || plural("0", "room", "rooms") != "0 rooms" || plural("12", "room", "rooms") != "12 rooms" {
		t.Errorf("plural")
	}
}

func TestRealmLink(t *testing.T) {
	if got := realmLink("gno.land/r/nym-warren001/stewards/v1"); got != "[`r/nym-warren001/stewards/v1`](/r/nym-warren001/stewards/v1)" {
		t.Errorf("realmLink = %q", got)
	}
	if got := realmLink("gno.land/r/a_b/c-d.e/v2"); got != "[`r/a_b/c-d.e/v2`](/r/a_b/c-d.e/v2)" {
		t.Errorf("realmLink = %q", got)
	}
	for _, bad := range []string{
		"", "gno.land/r/", "gno.land/p/nym-warren001/kit/v1", "gno.land/r/Upper/v1", "gno.land/r/a b",
		"gno.land/r/x](javascript:alert(1))", "gno.land/r/x`y", "gno.land/r/x\\", "gno.land/r/x\ny", "gno.land/r/caf\u00e9",
		"evil.land/r/x", "gno.land/r/" + strings.Repeat("a", 250),
	} {
		if got := realmLink(bad); got != "" {
			t.Errorf("realmLink(%q) = %q, want nothing", bad, got)
		}
	}
}

// unpct decodes a percent-encoded string (the browser's side of svgURI).
func unpct(s string) string {
	out := []byte{}
	for i := 0; i < len(s); i++ {
		if s[i] == '%' && i+2 < len(s) {
			n, err := strconv.ParseUint(s[i+1:i+3], 16, 8)
			if err == nil {
				out = append(out, byte(n))
				i += 2
				continue
			}
		}
		out = append(out, s[i])
	}
	return string(out)
}

// The world's own test of svgURI (world/v1, render_test.gno), on this copy.
func TestSvgURI(t *testing.T) {
	const prefix = "data:image/svg+xml;charset=utf-8,"
	long := strings.Repeat(`<path fill="#14101a" d="M0 0h1"/>`, 40)
	for _, svg := range []string{
		"",
		"<svg/>",
		`<svg width="100%"><rect fill="#abc"/></svg>`,
		"#",
		"%",
		"##%%#",
		`<text>%41 is not A, &#39; is</text>`,
		"<title>Caf\u00e9 \u65e5\u672c \u202e</title>#x",
		"a\nb\tc #",
		long,
		long + "\u00e9#" + long,
	} {
		got := svgURI(svg)
		if !strings.HasPrefix(got, prefix) {
			t.Fatalf("svgURI(%q) = %q", svg, got)
		}
		body := got[len(prefix):]
		for _, bad := range []string{"#", " ", "(", ")", "<", ">", "\"", "\n", "\\"} {
			if strings.Contains(body, bad) {
				t.Errorf("svgURI(%q) holds %q: %q", svg, bad, body)
			}
		}
		if dec := unpct(body); dec != svg {
			t.Errorf("svgURI(%q) decodes to %q", svg, dec)
		}
	}
}

// mustHave fails the test unless page holds every one of want.
func mustHave(t *testing.T, what, page string, want ...string) {
	t.Helper()
	for _, s := range want {
		if !strings.Contains(page, s) {
			t.Errorf("%s lacks %q", what, s)
		}
	}
}

// mustLack fails the test if page holds any of bad.
func mustLack(t *testing.T, what, page string, bad ...string) {
	t.Helper()
	for _, s := range bad {
		if strings.Contains(page, s) {
			t.Errorf("%s holds %q", what, s)
		}
	}
}

// The page as the launched world would give it, from fixed reads.
func TestPage(t *testing.T) {
	p := page(wjLaunched, roomCommons, "<svg>room</svg>", "<svg>map</svg>")
	if !strings.HasPrefix(p, "# Warren\n\nWarren is a shared world of rooms in text and pixel art, built so that strangers can add rooms to it. ") {
		t.Fatalf("page opens with:\n%s", p[:120])
	}
	mustHave(t, "launched page", p,
		"## Play\n\n- [Walk in as a ghost](/r/nym-warren001/world/v1:ghost/commons): ",
		"- [The world's page](/r/nym-warren001/world/v1): ",
		"![The room newcomers arrive in, as it is now]("+svgURI("<svg>room</svg>")+")",
		"![The map around the room newcomers arrive in, as it is now]("+svgURI("<svg>map</svg>")+")",
		"At block 1842396 the world holds 6 rooms, 1 player and 0 items.\n\n## Packages\n\n",
		"- [r/nym-warren001/world/v1](/r/nym-warren001/world/v1$source): ",
		"- [p/nym-warren001/kittest/v1](/p/nym-warren001/kittest/v1$source): ",
		"belong to [`r/nym-warren001/stewards/v1`](/r/nym-warren001/stewards/v1). ",
		"[REVIEW.md](https://github.com/OoJae/warren/blob/HEAD/REVIEW.md)",
		"## For agents\n\n",
		"`gno.land/r/nym-warren001/world/v1.WorldJSON()`",
		"`gno.land/r/nym-warren001/world/v1.RoomJSON(\"commons\")`",
		"`gno.land/r/nym-warren001/world/v1.PlayerJSON(\"name\")`",
	)
	mustLack(t, "launched page", p, "has moved", "rather than here", "every room is a realm")
	// The room's picture comes before the map, and both before the list.
	if i, j, k := strings.Index(p, "![The room"), strings.Index(p, "![The map"), strings.Index(p, "## Packages"); !(i < j && j < k) {
		t.Errorf("order: room %d, map %d, packages %d", i, j, k)
	}
	// Thirteen launch packages and this one, each linked to its source.
	if n := strings.Count(p, "$source): "); n != 14 {
		t.Errorf("%d package lines, want 14", n)
	}

	// Before a policy realm, and after a successor took over.
	wj := strings.Replace(wjLaunched, `"policy":"gno.land/r/nym-warren001/stewards/v1"`, `"policy":""`, 1)
	wj = strings.Replace(wj, `"successor":""`, `"successor":"gno.land/r/nym-warren001/world/v2"`, 1)
	p = page(wj, roomCommons, "<svg/>", "<svg/>")
	mustHave(t, "moved page", p,
		"> [!NOTE] This world has moved\n> Play on in [`r/nym-warren001/world/v2`](/r/nym-warren001/world/v2). ",
		"belong to the world's admin key, until a policy realm accepts governance. ",
	)
}

// No figure on the page is kept by hand: once the package paths and the
// pictures are taken out, every digit left is one the world's JSON gave.
func TestNoHandKeptFigures(t *testing.T) {
	p := page(wjLaunched, roomCommons, "<svg>0</svg>", "<svg>1</svg>")
	live := "At block 1842396 the world holds 6 rooms, 1 player and 0 items.\n\n"
	if !strings.Contains(p, live) {
		t.Fatalf("the page lacks the live line")
	}
	p = strings.Replace(p, live, "", 1)
	for _, cut := range []string{svgURI("<svg>0</svg>"), svgURI("<svg>1</svg>"), "nym-warren001", "v1", "v2"} {
		p = strings.ReplaceAll(p, cut, "")
	}
	for i := 0; i < len(p); i++ {
		if p[i] >= '0' && p[i] <= '9' {
			lo, hi := i-40, i+40
			if lo < 0 {
				lo = 0
			}
			if hi > len(p) {
				hi = len(p)
			}
			t.Errorf("a digit kept by hand: %q", p[lo:hi])
			return
		}
	}
}

// Nothing the world's JSON holds reaches the page unless it has the shape
// of what it should be.
func TestPageHostileReads(t *testing.T) {
	wj := `{"spawn":"x","policy":"gno.land/r/x](javascript:alert(1))","successor":"gno.land/r/<b>x</b>",` +
		`"rooms":"6","players":1,"items":1,"height":1}`
	for _, room := range []string{
		`{"path":"x","slug":"x)](javascript:alert(1)"}`,
		`{"path":"x","slug":"Commons"}`,
		`{"path":"x","slug":"-commons"}`,
		`{"path":"x","slug":"a\"b"}`,
		`{"path":"x","slug":""}`,
		`{"path":"x","slug":"` + strings.Repeat("a", 65) + `"}`,
		`{"path":"` + strings.Repeat("a", 400) + `","slug":"commons"}`, // beyond the head read
		"null",
		"",
	} {
		p := page(wj, room, "", "")
		mustLack(t, "page for "+room, p, ":ghost/", "javascript", "<b>", "has moved", "At block", "data:")
		mustHave(t, "page for "+room, p,
			"belong to the world's admin key, until a policy realm accepts governance. ",
			"`gno.land/r/nym-warren001/world/v1.RoomJSON(\"threshold\")`",
			"*To keep this page small, the room newcomers arrive in is drawn on [the world's page](/r/nym-warren001/world/v1) rather than here.*",
			"*To keep this page small, the map is drawn on [the world's page](/r/nym-warren001/world/v1) rather than here.*",
		)
	}
}

// However large the pictures, the page stays within maxPage, and the room's
// picture gives way first.
func TestPageBound(t *testing.T) {
	small := `<svg><rect fill="#123456"/></svg>`
	for _, c := range []struct {
		name              string
		scene, chart      string
		showRoom, showMap bool
	}{
		{"both small", small, small, true, true},
		{"both huge", strings.Repeat("x", 40000), strings.Repeat("y", 40000), false, false},
		// As at the launch, measured on a local chain: the Commons was
		// 20,766 bytes as a data: URI and the map 9,289.
		{"room gives way", strings.Repeat("x", 20700), strings.Repeat("y", 9250), false, true},
		{"room alone fits", strings.Repeat("x", 15000), strings.Repeat("y", 30000), true, false},
		{"map alone fits", strings.Repeat("x", 30000), strings.Repeat("y", 10000), false, true},
		// '#' and '%' triple when encoded: 9000 bytes of them become 27000.
		{"room too big once encoded", strings.Repeat("#", 9000), small, false, true},
		{"map too big once encoded", small, strings.Repeat("%", 9000), true, false},
	} {
		p := page(wjLaunched, roomCommons, c.scene, c.chart)
		if len(p) > maxPage {
			t.Errorf("%s: page is %d bytes", c.name, len(p))
		}
		if got := strings.Contains(p, "![The room"); got != c.showRoom {
			t.Errorf("%s: room shown %v", c.name, got)
		}
		if got := strings.Contains(p, "![The map"); got != c.showMap {
			t.Errorf("%s: map shown %v", c.name, got)
		}
		mustHave(t, c.name, p, "## Packages", "## For a reviewer", "## For agents")
		if !c.showRoom {
			mustHave(t, c.name, p, "*To keep this page small, the room newcomers arrive in is drawn on [its ghost page](/r/nym-warren001/world/v1:ghost/commons) rather than here.*")
		}
	}
	// Sizes on either side of the edge: never over.
	for n := 18000; n <= 26000; n += 250 {
		if p := page(wjLaunched, roomCommons, strings.Repeat("a", n), strings.Repeat("b", 30000-n)); len(p) > maxPage {
			t.Errorf("scene %d, map %d: page is %d bytes", n, 30000-n, len(p))
		}
	}
}
