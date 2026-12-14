// Ghost mode against a launched and seeded local gnodev (docs/design-web.md
// §1.3, §8): the spawn (the commons), walking by exits and by typing, look,
// who, @source, an unlisted room, hostile text, the rooms' narration, the
// map, and scene parity with the world's own SceneSVG.

import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";
import { qeval } from "./support/chain.ts";
import { HOSTILE_SAY, WISH_ECHO } from "./support/story.ts";

const rpc = `http://127.0.0.1:${process.env["WARREN_E2E_RPC_PORT"] ?? "29757"}`;

async function sceneSvg(page: Page): Promise<string> {
  const src = await page.locator(".scene-img").first().getAttribute("src");
  const prefix = "data:image/svg+xml;charset=utf-8,";
  expect(src?.startsWith(prefix)).toBe(true);
  return decodeURIComponent((src ?? "").slice(prefix.length));
}

async function type(page: Page, line: string): Promise<void> {
  const input = page.locator("#command");
  await input.fill(line);
  await input.press("Enter");
}

const log = (page: Page) => page.getByRole("log");

test.beforeEach(({ page }) => {
  page.on("dialog", (d) => { throw new Error(`unexpected dialog: ${d.message()}`); });
});

test("lands at the spawn, the commons, as a ghost", async ({ page }) => {
  await page.goto("/play");
  await expect(page).toHaveURL(/\/room\/commons$/);
  await expect(page.getByRole("img", { name: /^Pixel-art scene of The Commons/ })).toBeVisible();
  await expect(page.locator(".plate-title")).toHaveText("The Commons");
  await expect(page.locator(".prompt-label")).toContainText("ghost@commons");
  await expect(log(page)).toContainText("Exits: south");
  await expect(log(page)).toContainText("You're a ghost");
  await expect(page).toHaveTitle("The Commons · Warren");
});

test("walks by clicking a doorway and by typing", async ({ page }) => {
  await page.goto("/room/commons");
  await page.getByRole("navigation", { name: "Exits" }).getByRole("button", { name: /south/i }).click();
  await expect(page).toHaveURL(/\/room\/threshold$/);
  await expect(page.locator(".plate-title")).toHaveText("The Threshold");
  await expect(page.getByRole("img", { name: /^Pixel-art scene of The Threshold/ })).toBeVisible();
  await expect(log(page)).toContainText("Exits: north, east, west, south");

  await type(page, "e");
  await expect(page).toHaveURL(/\/room\/library$/);
  await type(page, "go west");
  await expect(page).toHaveURL(/\/room\/threshold$/);

  // a clickable exit in the terminal's look
  await log(page).getByRole("button", { name: "north", exact: true }).last().click();
  await expect(page).toHaveURL(/\/room\/commons$/);

  await type(page, "s");
  await expect(page).toHaveURL(/\/room\/threshold$/);
  await type(page, "n");
  await expect(page).toHaveURL(/\/room\/commons$/);
  await type(page, "n");
  await expect(log(page)).toContainText("You can't go that way.");
  await expect(page).toHaveURL(/\/room\/commons$/);
});

test("answers look, who, @exits, @source and examine; nudges the rest", async ({ page }) => {
  await page.goto("/room/commons");
  await expect(log(page)).toContainText("Exits: south");
  await type(page, "who");
  await expect(log(page)).toContainText(/\d+ players in the Warren\./);
  await type(page, "@exits");
  await expect(log(page)).toContainText("south → The Threshold (threshold)");
  await type(page, "@source");
  const link = log(page).getByRole("link", { name: /rooms\/commons\/v1\$source$/ });
  await expect(link).toHaveAttribute("href", /^http:\/\/127\.0\.0\.1:\d+\/r\/nym-warren001\/rooms\/commons\/v1\$source$/);
  await expect(link).toHaveAttribute("rel", /noopener/);
  await type(page, "examine silver feather");
  await expect(log(page)).toContainText("made by The Lamplit Library");
  await type(page, "take feather");
  await expect(log(page)).toContainText("Ghosts can look and walk. Type play to join.");
  await type(page, "play");
  await expect(page.getByRole("dialog", { name: "Play in the Warren" })).toBeVisible();
  await page.getByRole("button", { name: "Keep looking" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("history and tab completion", async ({ page }) => {
  await page.goto("/room/threshold");
  const input = page.locator("#command");
  await type(page, "who");
  await input.press("ArrowUp");
  await expect(input).toHaveValue("who");
  await input.fill("@ex");
  await input.press("Tab");
  await expect(input).toHaveValue("@exits ");
  await input.fill("go ");
  await input.press("Tab");
  await expect(page.locator(".cands")).toContainText("east");
  await input.press("Tab");
  await expect(input).toHaveValue(/^go (north|east|west|south)$/);
});

test("withholds an unlisted room's words", async ({ page }) => {
  await page.goto("/room/lab");
  await type(page, "e");
  await expect(log(page)).toContainText("That way is closed.");
  await page.goto("/room/crash");
  await expect(page.locator(".plate-title")).toHaveText("crash (unlisted)");
  await expect(page.getByRole("img", { name: "An unlisted room" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("onerror");
  await expect(page.locator("body")).not.toContainText("Crash");
  await page.getByRole("button", { name: /home/i }).click();
  await expect(page).toHaveURL(/\/room\/commons$/);
});

test("renders hostile speech as text", async ({ page }) => {
  await page.goto("/room/portalhall");
  await expect(log(page)).toContainText(HOSTILE_SAY);
  await expect(page.locator(".term-log img")).toHaveCount(0);
  await expect(page.locator('.term-log a[href^="javascript"]')).toHaveCount(0);
  // the spoofed title is not styled as a title
  await expect(page.locator(".ln-title")).toHaveText(["The Portal Hall"]);
});

test("draws a room's narration as the room's, under no one's name", async ({ page }) => {
  // cyrus's wish in the commons (kit.Reply.Echo), in the recent lines
  await page.goto("/room/commons");
  const wish = page.locator(".ln-narration").filter({ hasText: WISH_ECHO });
  await expect(wish).toHaveCount(1);
  await expect(wish).toContainText(`cyrus ${WISH_ECHO}`);
  await expect(wish.locator(".narr-mark")).toHaveText("»");
  await expect(wish.locator("button, a, img")).toHaveCount(0);
  await expect(page.locator(".ln-say").filter({ hasText: WISH_ECHO })).toHaveCount(0);
  // the tinker's lever and lens, told by the room
  await page.goto("/room/tinker");
  await expect(page.locator(".ln-narration").filter({ hasText: "hauls the lever down" })).toHaveCount(1);
  await expect(page.locator(".ln-narration").filter({ hasText: "grinds a lens" })).toHaveCount(1);
});

test("draws scenes byte-identical to the world's SceneSVG", async ({ page }) => {
  for (const slug of ["commons", "threshold", "tinker", "lab", "library"]) {
    await page.goto(`/room/${slug}`);
    await expect(page.locator(".scene-img").first()).toBeVisible();
    // let the poll settle so both reads see the same people
    await page.waitForTimeout(300);
    const local = await sceneSvg(page);
    const world = await qeval(rpc, `SceneSVG(${JSON.stringify(slug)})`);
    expect(local).toBe(world);
  }
});

test("the map walks into a room", async ({ page }) => {
  await page.goto("/map");
  await expect(page.getByRole("img", { name: /^Map of \d+ rooms/ })).toBeVisible();
  await page.getByRole("button", { name: /^The Lamplit Library/ }).click();
  await expect(page).toHaveURL(/\/room\/library$/);
});

test("profiles and not-found pages", async ({ page }) => {
  await page.goto("/player/ada");
  await expect(page.getByRole("heading", { name: "ada" })).toBeVisible();
  await expect(page.getByText("silver feather").first()).toBeVisible();
  // ada went home from the observatory: the journey reads "…, then The Commons"
  await expect(page.locator(".trail li.trail-lifts")).toHaveCount(1);
  await page.goto("/room/no-such-room");
  await expect(page.getByText("There is no room called no-such-room")).toBeVisible();
  await page.goto("/room/BAD%22slug");
  await expect(page.getByRole("heading")).toContainText(/nothing here|no room/i);
});

test("has no serious accessibility violations", async ({ page }) => {
  const check = async (): Promise<void> => {
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
  };
  for (const path of ["/room/commons", "/room/crash", "/map", "/player/ada", "/build", "/nowhere"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await check();
  }
  await page.goto("/room/threshold");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await check();
});
