// The brand's pages against the seeded local gnodev (docs/brand.md): the
// front page and its dig, walking in from it, the one try-it, reduced
// motion, small screens, and accessibility.

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.beforeEach(({ page }) => {
  page.on("dialog", (d) => { throw new Error(`unexpected dialog: ${d.message()}`); });
});

test("the front page says what Warren is and reads the world", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Warren: walk into someone's code");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Walk into\s*someone.s code\./);
  await expect(page.getByRole("img", { name: /Pixel-art scene of The Commons/ })).toBeVisible();
  // the five launch rooms, read live, and the one for the visitor
  for (const t of ["The Tinker's Workshop", "The Lamplit Library", "The Observatory", "The Portal Hall"]) {
    await expect(page.getByRole("heading", { name: t })).toBeAttached();
  }
  await expect(page.getByRole("heading", { name: "This one is yours." })).toBeAttached();
  await expect(page.getByText("gno.land/r/nym-warren001/rooms/tinker/v1")).toBeAttached();
  // the numbers are the chain's
  await expect(page.getByRole("heading", { name: "The world, now" })).toBeAttached();
  await expect(page.locator(".ld-num").first()).toHaveText(/^\d[\d,]*$/);
});

test("walks in as a ghost from the front page: the camera falls into the room, then the page is the room", async ({ page }) => {
  await page.goto("/");
  const go = page.getByRole("link", { name: "Walk in as a ghost" });
  // straight to the spawn once the reads say which room it is, not by way of /play
  await expect(go).toHaveAttribute("href", "/room/commons");
  // where the browser has WebGL2, the walk in is the camera's dive first
  const gl = await page.waitForFunction(() => document.querySelector(".ld.is-gl") !== null, null, { timeout: 10_000 }).then(() => true, () => false);
  await go.click();
  if (gl) await expect(page.locator(".ld.is-diving")).toHaveCount(1);
  await expect(page).toHaveURL(/\/room\/commons$/);
  await expect(page.locator(".prompt-label")).toContainText("ghost@commons");
});

test("with reduced motion, walking in goes at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const go = page.getByRole("link", { name: "Walk in as a ghost" });
  await expect(go).toHaveAttribute("href", "/room/commons");
  await go.click();
  await expect(page).toHaveURL(/\/room\/commons$/);
  await expect(page.locator(".ld")).toHaveCount(0);
});

test("/play goes where / used to: the spawn", async ({ page }) => {
  await page.goto("/play");
  await expect(page).toHaveURL(/\/room\/commons$/);
});

test("the lever is a preview the page says is one", async ({ page }) => {
  await page.goto("/");
  const chip = page.getByRole("button", { name: /pull lever/ });
  await chip.scrollIntoViewIfNeeded();
  await expect(chip).toHaveAccessibleDescription(/A preview, here only/);
  await chip.click();
  await expect(page.locator(".ld-try-out")).toHaveText(/You haul the lever down|You heave the lever up/);
  const first = await page.locator(".ld-try-out").textContent();
  await chip.click();
  await expect(page.locator(".ld-try-out")).not.toHaveText(first ?? "");
  // nothing was signed: the page holds no session
  await expect(page.locator(".prompt-label")).toHaveCount(0);
});

test("a lantern goes down the tunnel with the page, and walks into the empty chamber to light it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const tunnel = page.locator(".ld-tunnel");
  await expect(tunnel).toHaveCount(1);
  // a side passage into each chamber but the last
  await expect(page.locator(".ld-tn-stub")).toHaveCount(4);
  const lamp = page.locator(".ld-tn-lamp");
  const where = (): Promise<string | null> => lamp.getAttribute("transform");
  await page.evaluate(() => { window.scrollTo(0, (document.querySelector(".ld-dig")?.getBoundingClientRect().top ?? 0) + window.scrollY + 200); });
  await expect.poll(where).not.toBe("translate(-100 -100)");
  const first = await where();
  await page.evaluate(() => { window.scrollBy(0, 700); });
  await expect.poll(where).not.toBe(first);
  // it passes the passages it lights, and the trail behind it
  await expect(page.locator(".ld-tn-stub[data-lit]")).not.toHaveCount(0);
  await expect(tunnel).not.toHaveAttribute("data-arrived");
  // past the last chamber's middle, it has walked in
  await page.evaluate(() => {
    const st = document.querySelectorAll(".ld-ch-stage")[4]?.getBoundingClientRect();
    if (st) window.scrollTo(0, window.scrollY + st.top + st.height / 2 - window.innerHeight * 0.55 + 260);
  });
  await expect(tunnel).toHaveAttribute("data-arrived", "");
  await expect(page.locator(".ld-tn-stub[data-lit]")).toHaveCount(4);
  // and back up, it is out of the chamber again
  await page.evaluate(() => { window.scrollTo(0, 0); });
  await expect(tunnel).not.toHaveAttribute("data-arrived");
});

test("the tunnel keeps still under reduced motion, and leaves a phone's narrow page alone", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".ld-tunnel")).toHaveCount(1);
  await expect(page.locator(".ld-tn-lamp")).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.locator(".ld-tunnel")).toHaveCount(0);
});

test("with reduced motion the rooms are still pictures", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".ld.is-still")).toHaveCount(1);
  await expect(page.locator(".ld.is-gl")).toHaveCount(0);
  const lib = page.getByRole("img", { name: /Pixel-art scene of The Lamplit Library/ });
  await lib.scrollIntoViewIfNeeded();
  await expect(lib).toBeVisible();
});

test("fits a phone, with targets big enough to touch", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  for (const path of ["/", "/brand"]) {
    await page.goto(path);
    await expect(page.locator(".mk-main")).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, path).toBeLessThanOrEqual(0);
  }
  await page.goto("/");
  for (const b of await page.locator(".mk-main .btn, .ld-chip, .mk-menu-btn").all()) {
    const box = await b.boundingBox();
    if (box) expect(box.height).toBeGreaterThanOrEqual(44);
  }
  // the menu opens, and its links go where they say
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Build a room" })).toBeVisible();
});

test("the brand sheet shows the brand, made from the sixteen colours", async ({ page }) => {
  await page.goto("/brand");
  await expect(page).toHaveTitle("Brand · Warren");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A lantern in the burrow.");
  await expect(page.getByRole("img", { name: "The Warren mark, 32 pixels" })).toBeVisible();
  await expect(page.locator(".bs-pal li")).toHaveCount(16);
  await expect(page.getByRole("link", { name: "social.png" })).toHaveAttribute("href", "/brand/social.png");
});

test("keyboard: skip to content, then the header in order", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Warren, home" })).toBeFocused();
});

for (const path of ["/", "/brand"]) {
  test(`no serious accessibility violations on ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator(".mk-main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
}
