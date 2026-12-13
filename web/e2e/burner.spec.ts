// Instant play without a wallet (docs/design-web.md §2.3): the page makes a
// throwaway key in this browser, shows its address to fund, notices the
// funds, joins with it and signs every command itself, give and drop
// included. Here the faucet is gnodev's test1. Local chain only.

import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";
import { join } from "node:path";
import { type ChainEnv, qeval, sendCoins } from "./support/chain.ts";

const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
const rpc = `http://127.0.0.1:${rpcPort}`;

function env(): ChainEnv {
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  return { rpc, chainId: "dev", keysHome: keys, gnokey: join(process.env["HOME"] ?? "", "go/bin/gnokey") };
}

async function play(page: Page, line: string): Promise<void> {
  const before = await page.locator(".ln-echo .receipt").count();
  const input = page.locator("#command");
  await input.fill(line);
  await input.press("Enter");
  await expect.poll(() => page.locator(".ln-echo .receipt").count(), { timeout: 30_000 }).toBeGreaterThan(before);
}

async function accessible(page: Page): Promise<void> {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
}

test("burner: terms -> fund -> join -> play, the key signing everything", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/room/threshold");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Make my key" }).click();
  const dialog = page.getByRole("dialog", { name: "Play without a wallet" });
  await expect(dialog).toContainText("throwaway");
  await expect(dialog.getByRole("button", { name: "Make my key" })).toBeDisabled();
  await accessible(page);
  await dialog.getByRole("checkbox", { name: "I understand" }).check();
  await dialog.getByRole("button", { name: "Make my key" }).click();

  const address = (await dialog.getByTestId("burner-address").textContent({ timeout: 30_000 })) ?? "";
  expect(address).toMatch(/^g1[a-z0-9]{38}$/);
  await accessible(page);
  await sendCoins(env(), "test1", address, 10_000_000);

  const joinDialog = page.getByRole("dialog", { name: "Join the Warren" });
  await expect(joinDialog).toBeVisible({ timeout: 30_000 });
  await joinDialog.getByRole("textbox", { name: "Name" }).fill("pip");
  await expect(joinDialog.locator(".field-ok")).toContainText("Free to take.");
  await joinDialog.getByRole("button", { name: "Join", exact: true }).click();
  await expect(joinDialog).toBeHidden({ timeout: 30_000 });

  const chip = page.locator(".chip");
  await expect(chip).toContainText("Burner key");
  await expect(chip).toContainText("pip");
  // a newcomer arrives in the spawn, the commons, where dot left a feather
  await expect(page).toHaveURL(/\/room\/commons$/, { timeout: 30_000 });
  await play(page, "look");
  await play(page, "'Made a key, joined, and here I am.");
  await expect(page.getByRole("log")).toContainText("Made a key, joined, and here I am.");
  // a master-only verb: the burner is the master, so it just signs
  await play(page, "take feather");
  await play(page, "drop feather");
  await expect(page.locator(".ln").filter({ hasText: "Needs your wallet" })).toHaveCount(0);
  expect(await qeval(rpc, 'PlayerJSON("pip")')).toContain('"pip"');

  // the key survives a reload, and the top bar says so before the play chunk loads
  await page.reload();
  await page.getByRole("button", { name: "Continue playing as pip" }).click();
  await expect(chip).toContainText("pip", { timeout: 30_000 });
  // and on a direct load of another page
  await page.goto("/map");
  await expect(page.getByRole("button", { name: "Continue playing as pip" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play", exact: true })).toHaveCount(0);
});
