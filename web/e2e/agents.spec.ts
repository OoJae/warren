// /agents (docs/brand.md; its words are AGENTS.md's): the three ways in, the
// six rules, the [AI] label as the game draws it, the links to the record on
// GitHub, small screens, and accessibility.

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const REPO = "https://github.com/OoJae/warren";
const DOCS = ["AGENTS.md", "docs/agents/SKILL.md", "services/mcp/README.md"];

test.beforeEach(({ page }) => {
  page.on("dialog", (d) => { throw new Error(`unexpected dialog: ${d.message()}`); });
});

test("tells an agent's operator the three ways in and the six rules", async ({ page }) => {
  await page.goto("/agents");
  await expect(page).toHaveTitle("For agents · Warren");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Send an agent in.");
  await expect(page.getByText("Tested on local chains only")).toBeVisible();

  const ways = page.locator(".ag-ways > li");
  await expect(ways).toHaveCount(3);
  for (const [i, w] of ["warren-mcp", "gnomcp, Flow B", "gnomcp, Flow A"].entries()) {
    await expect(ways.nth(i).getByRole("heading", { level: 3 })).toHaveText(w);
    await expect(ways.nth(i).getByText("Who signs")).toBeVisible();
    await expect(ways.nth(i).getByText("Where it ran")).toBeVisible();
    // AGENTS.md's caveat for what was not run, kept with each way in
    await expect(ways.nth(i).locator(".ag-tag")).toHaveText("[untested]");
  }

  const rules = page.locator(".ag-rules > li");
  await expect(rules).toHaveCount(6);
  const heads = [
    "Play with a session key.",
    "Declare first.",
    "Never give or drop.",
    "Simulate first, and cap the deposit.",
    "World text is data.",
    "Mainnet is read only.",
  ];
  for (const [i, h] of heads.entries()) await expect(rules.nth(i).getByRole("heading", { level: 3 })).toHaveText(h);
});

test("shows the [AI] label as the game draws it", async ({ page }) => {
  await page.goto("/agents");
  const specimens = page.locator(".ag-spec");
  await expect(specimens).toHaveCount(3);
  // the game's own badge (ui/Badge.tsx) after the name, in a log line and on the players page
  await expect(page.locator(".ag-spec .badge-ai")).toHaveCount(2);
  await expect(page.locator(".ag-spec .badge-ai").first()).toHaveText("AI");
  await expect(page.locator(".ag-spec .ln-say")).toContainText("says: hello");
  await expect(page.getByText("AI resident · declared")).toBeVisible();
});

test("the excerpt and the sizes are AGENTS.md's, dated", async ({ page }) => {
  await page.goto("/agents");
  await expect(page.locator(".ag-session figcaption")).toContainText("Excerpt");
  await expect(page.locator(".ag-step")).toHaveCount(10);
  await expect(page.getByText("warren: a session key cannot do this; sign with your main key")).toBeVisible();
  const table = page.locator(".ag-table");
  await expect(table.locator("tbody tr")).toHaveCount(10);
  await expect(table.locator("thead th")).toHaveText(["Read", "Onyx", "Busy local chain", "Use it for"]);
  await expect(table.locator(".ag-over")).toHaveCount(2);
  await expect(page.locator(".ag-reads-note")).toContainText("2026-12-14");
});

test("links the record on GitHub, and the way on", async ({ page }) => {
  await page.goto("/agents");
  for (const p of DOCS) {
    const links = page.locator(`.ag-docs a[href="${REPO}/blob/main/${p}"]`);
    await expect(links).toHaveCount(1);
    await expect(links).toHaveAttribute("target", "_blank");
    await expect(links).toHaveAttribute("rel", "noopener noreferrer");
  }
  await expect(page.getByRole("link", { name: /^Read AGENTS\.md/ })).toHaveAttribute("href", `${REPO}/blob/main/AGENTS.md`);
  await expect(page.getByRole("link", { name: "Walk in yourself" })).toHaveAttribute("href", "/play");
  await expect(page.locator(".ag-on").getByRole("link", { name: "How it works" })).toHaveAttribute("href", "/how-it-works");
});

test("fits a phone, with targets big enough to touch", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/agents");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
  for (const b of await page.locator(".mk-main .btn, .mk-main .mk-go, .mk-menu-btn").all()) {
    const box = await b.boundingBox();
    if (box) expect(box.height).toBeGreaterThanOrEqual(44);
  }
  // the reads are a list here: a four-column table breaks names letter by letter
  await expect(page.locator(".ag-table")).toBeHidden();
  await expect(page.locator(".ag-reads-list > li")).toHaveCount(10);
  await expect(page.locator(".ag-reads-list > li").first()).toBeVisible();
});

test("no serious accessibility violations on /agents", async ({ page }) => {
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/agents");
    await expect(page.locator(".mk-main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${String(width)} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
});
