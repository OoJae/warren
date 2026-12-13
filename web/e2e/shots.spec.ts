// Screenshots of every screen at 1280 and 390 wide, for design review.
// Runs only when WARREN_SHOTS_DIR is set:
//   WARREN_SHOTS_DIR=/some/dir npx playwright test shots

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { type ChainEnv, GNOKEY, mustCall } from "./support/chain.ts";
import { installMockWallet } from "./support/mock-wallet.ts";

const dir = process.env["WARREN_SHOTS_DIR"] ?? "";
test.skip(dir === "", "set WARREN_SHOTS_DIR to take screenshots");

const sizes = [
  { tag: "1280", width: 1280, height: 800 },
  { tag: "390", width: 390, height: 844 },
] as const;

function env(): { env: ChainEnv; ada: { key: string; address: string } } {
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  const players = JSON.parse(readFileSync(join(keys, "players.json"), "utf8")) as { name: string; key: string; address: string }[];
  const ada = players.find((p) => p.name === "ada");
  if (!ada) throw new Error("no ada");
  const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
  return { env: { rpc: `http://127.0.0.1:${rpcPort}`, chainId: "dev", keysHome: keys, gnokey: GNOKEY }, ada };
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1400);
}

async function shot(page: Page, name: string, tag: string): Promise<void> {
  await settle(page);
  await page.screenshot({ path: join(dir, `${name}-${tag}.png`), fullPage: false });
}

for (const s of sizes) {
  test.describe(`screens at ${s.tag}`, () => {
    test.use({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: s.tag === "390" ? 2 : 1, hasTouch: s.tag === "390" });

    test(`ghost rooms ${s.tag}`, async ({ page }) => {
      // the landing page: "/" is the spawn, the commons
      await page.goto("/");
      await expect(page).toHaveURL(/\/room\/commons$/);
      await expect(page.locator(".scene-img").first()).toBeVisible();
      await shot(page, "01-landing-commons-ghost", s.tag);
      for (const [i, slug] of ["threshold", "library", "tinker", "observatory", "portalhall", "liar", "crash"].entries()) {
        await page.goto(`/room/${slug}`);
        await expect(page.locator(".scene").first()).toBeVisible();
        await shot(page, `02${"abcdefg".charAt(i)}-${slug}-ghost`, s.tag);
      }
    });

    test(`ghost commands ${s.tag}`, async ({ page }) => {
      await page.goto("/room/commons");
      await expect(page.locator(".scene-img").first()).toBeVisible();
      const input = page.locator("#command");
      for (const c of ["who", "@exits", "examine feather", "take feather"]) {
        await input.fill(c);
        await input.press("Enter");
        await page.waitForTimeout(400);
      }
      await input.fill("ex");
      await input.press("Tab");
      await shot(page, "07-commons-commands", s.tag);
    });

    test(`pages ${s.tag}`, async ({ page }) => {
      await page.goto("/map");
      await expect(page.locator(".map img")).toBeVisible();
      await shot(page, "08-map", s.tag);
      await page.goto("/player/ada");
      await expect(page.getByRole("heading", { name: "ada" })).toBeVisible();
      await shot(page, "09-player", s.tag);
      await page.goto("/build");
      await expect(page.locator("#workshop")).toBeVisible(); // its own chunk
      await shot(page, "10-build", s.tag);
      await page.goto("/room/no-such-room");
      await shot(page, "11-room-not-found", s.tag);
      await page.goto("/nowhere/at/all");
      await shot(page, "12-not-found", s.tag);
      await page.goto("/room/commons");
      await expect(page.locator(".scene-img").first()).toBeVisible();
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await expect(page.locator("dialog[open]")).toBeVisible();
      await shot(page, "13-play-dialog", s.tag);
    });

    test(`loading and closed world ${s.tag}`, async ({ page }) => {
      const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
      await page.route(`http://127.0.0.1:${rpcPort}/**`, async (route) => {
        await new Promise((r) => setTimeout(r, 4000));
        await route.continue().catch(() => undefined);
      });
      await page.goto("/room/commons");
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(dir, `16-loading-${s.tag}.png`) });
      await page.unrouteAll({ behavior: "ignoreErrors" });
      // the world realm missing on this network
      await page.route(`http://127.0.0.1:${rpcPort}/**`, (route) => route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { response: { ResponseBase: { Error: { "@type": "/vm.InvalidPkgPathError" }, Data: null, Log: "package not found" }, Height: "0" } } }),
      }));
      await page.goto("/");
      await expect(page.getByRole("heading", { name: /isn't open/ })).toBeVisible();
      await shot(page, "17-world-not-open", s.tag);
    });

    test(`playing ${s.tag}`, async ({ page }) => {
      test.setTimeout(120_000);
      const e = env();
      await installMockWallet(page, e.env, e.ada);
      await page.goto("/room/commons");
      await expect(page.locator(".scene-img").first()).toBeVisible();
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await page.getByRole("button", { name: /mock/i }).click();
      await expect(page.locator(".chip")).toBeVisible();
      await page.waitForURL(/\/room\/commons$/);
      const input = page.locator("#command");
      await input.fill("look");
      await input.press("Enter");
      await expect(page.locator(".ln-echo .receipt").last()).not.toHaveText("", { timeout: 30_000 });
      await input.fill("say Lovely evening for it.");
      await input.press("Enter");
      await expect(page.locator(".ln-echo").last().locator(".receipt")).toContainText(/GNOT|free|refused/, { timeout: 30_000 });
      // another player in the room: cyrus speaks and wishes, and the fountain's narration comes in live
      await mustCall(e.env, "cyrus", "Do", ["'Evening, ada. Watch this."], { gas: 80_000_000 });
      await mustCall(e.env, "cyrus", "Do", ["wish"], { gas: 80_000_000 });
      await expect(page.locator(".ln-narration.ln-live").last()).toContainText("cyrus tosses a coin", { timeout: 20_000 });
      await shot(page, "14-playing-two-players-narration", s.tag);
      if (s.tag === "390") {
        await page.getByRole("button", { name: /^Here/ }).click();
        await shot(page, "15-mobile-here-sheet", s.tag);
      }
    });
  });
}
