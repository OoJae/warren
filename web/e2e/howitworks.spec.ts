// /how-it-works (docs/brand.md): what happens when a player types a command,
// the rules that keep a room's code to its own room, each linked to the
// attack test that proves it, small screens and accessibility.

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.beforeEach(({ page }) => {
  page.on("dialog", (d) => { throw new Error(`unexpected dialog: ${d.message()}`); });
});

test("says what happens when you type, step by step", async ({ page }) => {
  await page.goto("/how-it-works");
  await expect(page).toHaveTitle("How it works · Warren");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every reply is checked.");
  await expect(page.getByRole("heading", { level: 2, name: "What happens when you type" })).toBeVisible();
  // a true numbered sequence: an ordered list of six, numbered 01 to 06, in the world's own order
  const steps = page.getByRole("list", { name: "The steps of one command" }).locator(":scope > li");
  await expect(steps).toHaveCount(6);
  await expect(steps.locator(".hw-num")).toHaveText(["01", "02", "03", "04", "05", "06"]);
  await expect(steps.getByRole("heading", { level: 3 })).toHaveText([
    "The call must come from a wallet",
    "The line is read",
    "The world takes its own verbs",
    "The room's own code answers",
    "The world checks the reply",
    "Then, and only then, it applies",
  ]);
  await expect(steps.nth(3)).toContainText("In the room's realm");
  await expect(page.locator(".hw-flow-fig figcaption")).toContainText("One command is one transaction");
  // the costs are a table with headers
  await expect(page.getByRole("columnheader", { name: "Gas used" })).toBeVisible();
});

test("links every rule to the attack test that proves it", async ({ page }) => {
  await page.goto("/how-it-works");
  const cards = page.locator(".hw-rules > li");
  await expect(cards).toHaveCount(9);
  for (const a of await cards.getByRole("link").all()) {
    await expect(a).toHaveAttribute("href", /^https:\/\/github\.com\/OoJae\/warren\/blob\/main\/gno\/r\/nym-warren001\/attacks\/suite\/v1\/filetests\/attack_[a-z]+_filetest\.gno$/);
    await expect(a).toHaveAttribute("target", "_blank");
  }
  // every source the page links is a file on the main branch of the repository
  for (const a of await page.locator(".mk-main a.hw-src").all()) {
    await expect(a).toHaveAttribute("href", /^https:\/\/github\.com\/OoJae\/warren\/blob\/main\/[\w./-]+(#[\w-]+)?$/);
  }
});

test("ends with a way on", async ({ page }) => {
  await page.goto("/how-it-works");
  const end = page.locator(".hw-end");
  await expect(end.getByRole("link", { name: "Walk in" })).toHaveAttribute("href", "/play");
  await expect(end.getByRole("link", { name: /Build a room/ })).toHaveAttribute("href", "/builders");
});

test("fits a phone, with targets big enough to touch", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/how-it-works");
  await expect(page.locator(".mk-main")).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
  for (const b of await page.locator(".mk-main .btn, .mk-main .mk-go, .mk-main a.hw-src").all()) {
    const box = await b.boundingBox();
    if (box) expect(box.height).toBeGreaterThanOrEqual(44);
  }
});

test("no serious accessibility violations on /how-it-works", async ({ page }) => {
  await page.goto("/how-it-works");
  await expect(page.locator(".mk-main")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});
