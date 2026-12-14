package window

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	_ "gno.land/r/nym-warren001/rooms/commons/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// picture returns the SVG inside a page's image, decoded as a browser
// decodes a data: URI, and the link around it.
func picture(t *testing.T, page string) (svg, link string) {
	t.Helper()
	const start = "[![The room "
	const uri = "data:image/svg+xml;charset=utf-8,"
	i := strings.Index(page, start)
	j := strings.Index(page, "]("+uri)
	k := strings.Index(page, ")](")
	if i < 0 || j < i || k < j {
		t.Fatalf("no linked image: %.200s", page)
	}
	body := page[j+2+len(uri) : k]
	link = page[k+3 : len(page)-2] // the page ends with ")\n"
	const hex = "0123456789ABCDEF"
	var b strings.Builder
	for i := 0; i < len(body); i++ {
		if body[i] != '%' {
			b.WriteByte(body[i])
			continue
		}
		b.WriteByte(byte(strings.IndexByte(hex, body[i+1])<<4 | strings.IndexByte(hex, body[i+2])))
		i += 2
	}
	return b.String(), link
}

func TestRender(cur realm, t *testing.T) {
	page := Render("")
	svg, link := picture(t, page)
	if !strings.HasPrefix(page, "# A window on the Warren\n\n[![The room commons, live](data:image/svg+xml;charset=utf-8,") {
		t.Errorf("page: %.200s", page)
	}
	if svg != world.SceneSVG("commons") || !strings.HasPrefix(svg, "<svg") {
		t.Errorf("the image is not the world's picture of the Commons: %.200s", svg)
	}
	if link != "/r/nym-warren001/world/v1:ghost/commons" {
		t.Errorf("link: %q", link)
	}
	// Live: a player who joins stands in the Threshold, the test world's
	// spawn, and the next render of the Threshold draws them.
	before, _ := picture(t, Render("threshold"))
	if strings.Contains(before, "zoe") {
		t.Fatalf("zoe is drawn before she joins")
	}
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("zoe")))
	world.Join(cross(cur), "zoe")
	after, _ := picture(t, Render("threshold"))
	if !strings.Contains(after, ">zoe<") || after != world.SceneSVG("threshold") {
		t.Errorf("zoe is not drawn after she joins: %.300s", after)
	}
	for _, p := range []string{"nosuch", "../commons", "Commons", "commons)", strings.Repeat("a", 25)} {
		if got := Render(p); got != "# A window on the Warren\n\nNo such room.\n" {
			t.Errorf("Render(%q) = %.80q", p, got)
		}
	}
}
