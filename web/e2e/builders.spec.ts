// /builders against the seeded local gnodev (docs/brand.md): what a room
// is, the Workshop's seven templates and the four steps, the rooms already
// built read live, the way to the Workshop, small screens, accessibility.

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/** The launch rooms tools/launch.sh lists, by slug and title. */
const LAUNCH: readonly (readonly [string, string])[] = [
  ["commons", "The Commons"],
  ["library", "The Lamplit Library"],
  ["tinker", "The Tinker's Workshop"],
  ["observatory", "The Observatory"],
  ["portalhall", "The Portal Hall"],
];

test.beforeEach(({ page }) => {
  page.on("dialog", (d) => { throw new Error(`unexpected dialog: ${d.message()}`); });
});

test("says what a room is, with the Workshop's seven templates and four steps", async ({ page }) => {
  await page.goto("/builders");
  await expect(page).toHaveTitle("Build a room · Warren");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dig a room of your own.");
  await expect(page.getByRole("img", { name: "An empty cave room with one lantern lit, waiting for its builder." })).toBeVisible();

  const templates = page.getByRole("list", { name: "The Workshop's seven templates" });
  await expect(templates.getByRole("listitem")).toHaveCount(7);
  await expect(templates.getByRole("heading", { level: 3 })).toHaveText(["Door", "Container", "Dialogue", "Riddle", "Item gate", "Per-player lock", "Scenery"]);

  const steps = page.getByRole("list", { name: "Four steps" });
  await expect(steps.getByRole("listitem")).toHaveCount(4);
  await expect(steps.getByRole("heading", { level: 3 })).toHaveText(["Write it", "Check it", "Deploy it", "Dig a door"]);
  // the code is the repo's, in the world's face
  await expect(steps.getByText("func Dig(cur realm, from, dir, to, back string) {")).toBeVisible();
  await expect(steps.getByRole("link", { name: /web\/src\/build\/templates\.ts/ })).toHaveAttribute("href", /\/blob\/main\/web\/src\/build\/templates\.ts$/);
});

test("shows the rooms already built, read live, each linking to its room", async ({ page }) => {
  await page.goto("/builders");
  const rooms = page.getByRole("list", { name: "Rooms read live from the chain" });
  for (const [slug, title] of LAUNCH) {
    await expect(rooms.getByRole("link", { name: title, exact: true })).toHaveAttribute("href", `/room/${slug}`);
    await expect(rooms.getByRole("img", { name: `Pixel-art scene of ${title}.` })).toBeVisible();
  }
  expect(await rooms.getByRole("listitem").count()).toBeLessThanOrEqual(12);
  // listed rooms only (the e2e setup unlists crash), and not the world's own Threshold
  await expect(rooms.getByText(/Crash/)).toHaveCount(0);
  await expect(rooms.getByRole("link", { name: "The Threshold" })).toHaveCount(0);
  await expect(rooms.getByText(/^g1\w{4}…\w{4}$/).first()).toBeVisible();
});

test("the Workshop is one click away, and how it works another", async ({ page }) => {
  await page.goto("/builders");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "How it works" })).toHaveAttribute("href", "/how-it-works");
  const go = main.getByRole("link", { name: "Open the Workshop" });
  await expect(go).toHaveClass(/btn-gold/);
  await go.click();
  await expect(page).toHaveURL(/\/build$/);
});

test("fits a phone, with targets big enough to touch", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/builders");
  await expect(page.getByRole("list", { name: "Rooms read live from the chain" }).getByRole("img").first()).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
  for (const b of await page.locator(".mk-main .btn, .mk-main .mk-go, .bd-room, .bd-more a, .bd-code figcaption a, .bd-proof a").all()) {
    const box = await b.boundingBox();
    if (box) expect(box.height).toBeGreaterThanOrEqual(44);
  }
});

test("no serious accessibility violations on /builders", async ({ page }) => {
  await page.goto("/builders");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Rooms read live from the chain" }).getByRole("img").first()).toBeVisible();
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});
