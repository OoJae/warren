// Screenshots of the play flow (Adena stand-in and burner) at 1280 and 390
// wide, for design review. Runs only when WARREN_SHOTS_DIR is set:
//   WARREN_SHOTS_DIR=/some/dir npx playwright test play-shots

import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { type ChainEnv, sendCoins } from "./support/chain.ts";
import { installAdenaMock } from "./support/adena-mock.ts";

const dir = process.env["WARREN_SHOTS_DIR"] ?? "";
test.skip(dir === "", "set WARREN_SHOTS_DIR to take screenshots");

const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
const rpc = `http://127.0.0.1:${rpcPort}`;

function env(): ChainEnv {
  return { rpc, chainId: "dev", keysHome: process.env["WARREN_E2E_KEYS"] ?? "", gnokey: join(process.env["HOME"] ?? "", "go/bin/gnokey") };
}

const sizes = [
  { tag: "1280", width: 1280, height: 800, name: "wide" },
  { tag: "390", width: 390, height: 844, name: "narrow" },
] as const;

async function shot(page: Page, name: string, tag: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(dir, `${name}-${tag}.png`) });
}

async function play(page: Page, line: string): Promise<void> {
  const before = await page.locator(".ln-echo .receipt").count();
  const input = page.locator("#command");
  await input.fill(line);
  await input.press("Enter");
  await expect.poll(() => page.locator(".ln-echo .receipt").count(), { timeout: 30_000 }).toBeGreaterThan(before);
}

for (const s of sizes) {
  test.describe(`play flow at ${s.tag}`, () => {
    test.use({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: s.tag === "390" ? 2 : 1, hasTouch: s.tag === "390" });

    test(`adena ${s.tag}`, async ({ page }) => {
      test.setTimeout(180_000);
      const adena = await installAdenaMock(page, { rpc, chainId: "dev" });
      await sendCoins(env(), "test1", adena.address, 50_000_000);
      await page.goto("/room/commons");
      await expect(page.locator(".scene-img").first()).toBeVisible();
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await shot(page, "20-play-choices", s.tag);
      await page.getByRole("button", { name: "Connect Adena" }).click();

      const joinDialog = page.getByRole("dialog", { name: "Join the Warren" });
      await joinDialog.getByRole("textbox", { name: "Name" }).fill(s.name);
      await expect(joinDialog.locator(".field-ok")).toBeVisible();
      await shot(page, "21-join-preview", s.tag);
      await joinDialog.getByText("What Adena will show").click();
      await joinDialog.getByText("What Adena will show").scrollIntoViewIfNeeded();
      await shot(page, "22-join-grant-details", s.tag);
      await joinDialog.getByRole("button", { name: "Join and start a play session" }).click();
      await expect(joinDialog).toBeHidden({ timeout: 30_000 });
      // a newcomer arrives in the spawn, the commons
      await expect(page).toHaveURL(/\/room\/commons$/, { timeout: 30_000 });
      await play(page, "say Evening, all. Playing on a session key.");
      await shot(page, "23-playing-session", s.tag);

      await play(page, "s");
      await play(page, "e");
      await play(page, "answer star");
      await page.locator("#command").fill("drop feather");
      await page.locator("#command").press("Enter");
      await expect.poll(() => adena.approvals(), { timeout: 30_000 }).toBe(2);
      await expect(page.locator(".ln-echo").filter({ hasText: "drop feather" }).locator(".receipt")).toContainText("main key", { timeout: 30_000 });
      await shot(page, "24-needs-wallet", s.tag);

      await play(page, "w");
      await play(page, "s");
      await play(page, "w");
      await page.locator("#command").fill("hoard");
      await page.locator("#command").press("Enter");
      await expect(page.locator(".ln-error").last()).toContainText("cap", { timeout: 30_000 });
      await shot(page, "25-deposit-cap", s.tag);

      const key = adena.granted.at(0);
      if (key) await adena.revokeOutOfBand(key);
      await page.locator("#command").fill("look");
      await page.locator("#command").press("Enter");
      await expect(page.locator(".ln-hint").last()).toContainText("Renew", { timeout: 30_000 });
      await shot(page, "26-session-revoked", s.tag);
      await page.locator(".ln-hint").last().getByRole("button", { name: /Renew/ }).click();
      await shot(page, "27-grant-dialog", s.tag);
      await page.getByRole("button", { name: "Approve in Adena" }).click();
      await expect(page.locator(".chip")).toContainText(/GNOT/, { timeout: 30_000 });
      await page.locator(".chip").click();
      await expect(page.getByTestId("session-left")).toBeVisible();
      await shot(page, "28-session-panel", s.tag);
      await page.getByText("Raw grant").click();
      await shot(page, "29-session-panel-raw", s.tag);
    });

    test(`burner ${s.tag}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.goto("/room/threshold");
      await expect(page.locator(".scene-img").first()).toBeVisible();
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await page.getByRole("button", { name: "Make my key" }).click();
      const dialog = page.getByRole("dialog", { name: "Play without a wallet" });
      await expect(dialog).toContainText("throwaway");
      await shot(page, "30-burner-terms", s.tag);
      await dialog.getByRole("checkbox", { name: "I understand" }).check();
      await dialog.getByRole("button", { name: "Make my key" }).click();
      await expect(dialog.getByTestId("burner-address")).toBeVisible();
      await shot(page, "31-burner-fund", s.tag);
    });
  });
}
