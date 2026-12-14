// A page's chunk that fails to load (ui/chunks.ts). For a few seconds after a
// deploy the host can answer a new chunk's address with the site's page
// instead of the script; the client waits and asks again, then reloads the
// page once, then says the page could not be shown. Here the dev server's
// module for the brand's pages is answered with HTML, as the host did.

import { type Page, expect, test } from "@playwright/test";

const MARKETING = "**/src/marketing/Marketing.tsx*";

/** Answer the brand pages' module with the site's page `times` times (every time when undefined); counts the asks. */
async function breakChunk(page: Page, times?: number): Promise<{ asks: () => number }> {
  let asks = 0;
  await page.route(MARKETING, async (route) => {
    asks++;
    if (times === undefined || asks <= times) {
      await route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Warren</title>" });
      return;
    }
    await route.continue();
  });
  return { asks: () => asks };
}

test.beforeEach(({ page }) => {
  page.on("dialog", (d) => { throw new Error(`unexpected dialog: ${d.message()}`); });
});

test("a page whose chunk fails once still opens, by asking again, without a reload", async ({ page }) => {
  const chunk = await breakChunk(page, 1);
  let loads = 0;
  page.on("load", () => { loads++; });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Walk into\s*someone.s code\./);
  expect(chunk.asks()).toBe(2);
  expect(loads).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem("warren.chunk-reload"))).toBeNull();
});

test("a page whose chunk never comes reloads once, then says so and offers a reload", async ({ page }) => {
  test.setTimeout(90_000);
  const chunk = await breakChunk(page);
  let loads = 0;
  page.on("load", () => { loads++; });
  await page.goto("/");
  const alert = page.getByRole("alert");
  // four asks (three waits, 12 s), a reload, then four more
  await expect(alert).toContainText("This page could not be shown", { timeout: 45_000 });
  expect(loads).toBe(2);
  expect(chunk.asks()).toBe(8);
  // the page it names is the way back, once the chunk is there again
  await page.unroute(MARKETING);
  await alert.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Walk into\s*someone.s code\./);
});
