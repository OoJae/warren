// Playing through the command pipeline with the dev mock wallet (signs as a
// seeded player with gnokey on the local chain). The real Adena and session
// signers plug into the same port (docs/design-web.md §3.6).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { type ChainEnv, mustCall, qeval } from "./support/chain.ts";
import { installMockWallet } from "./support/mock-wallet.ts";
import { WISH_ECHO } from "./support/story.ts";

const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";

function player(name: string): { key: string; address: string } {
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  const all = JSON.parse(readFileSync(join(keys, "players.json"), "utf8")) as { name: string; key: string; address: string }[];
  const p = all.find((x) => x.name === name);
  if (!p) throw new Error(`no seeded player ${name}`);
  return p;
}

async function type(page: Page, line: string): Promise<void> {
  const input = page.locator("#command");
  await input.fill(line);
  await input.press("Enter");
}

test("plays as a seeded player: speech, a receipt, a move, a refusal", async ({ page }) => {
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  const mock = await installMockWallet(page, { rpc: `http://127.0.0.1:${rpcPort}`, chainId: "dev", keysHome: keys, gnokey: join(process.env["HOME"] ?? "", "go/bin/gnokey") }, player("cyrus"));
  await page.goto("/room/threshold");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Play as mock" }).click();
  await expect(page.locator(".chip")).toContainText("cyrus");
  // connecting takes you to where your player stands
  const at = (JSON.parse(await qeval(`http://127.0.0.1:${rpcPort}`, 'PlayerJSON("cyrus")')) as { slug: string }).slug;
  await expect(page).toHaveURL(new RegExp(`/room/${at}$`));
  await expect(page.locator(".prompt-label")).toContainText(`cyrus@${at}`);

  await type(page, "home");
  await expect(page).toHaveURL(/\/room\/commons$/, { timeout: 30_000 });
  await type(page, "s");
  await expect(page).toHaveURL(/\/room\/threshold$/, { timeout: 30_000 });
  await type(page, "n");
  await expect(page).toHaveURL(/\/room\/commons$/, { timeout: 30_000 });
  await expect(page.locator(".plate-title")).toHaveText("The Commons");

  await type(page, "say The fountain sounds like rain.");
  const echo = page.locator(".ln-echo").filter({ hasText: "say The fountain sounds like rain." });
  await expect(echo.locator(".receipt")).toContainText(/GNOT/, { timeout: 30_000 });
  await expect(page.getByRole("log")).toContainText("The fountain sounds like rain.");

  // the world's stock refusal, styled as one
  await type(page, "fly");
  await expect(page.locator(".ln-refusal").last()).toContainText('"fly" is not a command here.', { timeout: 30_000 });

  // one edit from a word that works here: the world's did-you-mean, still a refusal
  await type(page, "drnk");
  await expect(page.locator(".ln-refusal").last()).toContainText('"drnk" is not a command here. Did you mean drink?', { timeout: 30_000 });

  await type(page, "s");
  await expect(page).toHaveURL(/\/room\/threshold$/, { timeout: 30_000 });
  await type(page, "e");
  await expect(page).toHaveURL(/\/room\/library$/, { timeout: 30_000 });
  await expect(page.locator("#here")).toContainText("cyrus");
  await type(page, "w");
  await expect(page).toHaveURL(/\/room\/threshold$/, { timeout: 30_000 });
  await type(page, "n");
  await expect(page).toHaveURL(/\/room\/commons$/, { timeout: 30_000 });
  expect(mock.sent.length).toBeGreaterThanOrEqual(3);
  expect(mock.sent.every((s) => s.startsWith("Do("))).toBe(true);
  expect(mock.simulated.length).toBeGreaterThanOrEqual(4);
});

test("two players in the commons: one hears the other's wish as the room's narration, never their own", async ({ page }) => {
  test.setTimeout(120_000);
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  const env: ChainEnv = { rpc: `http://127.0.0.1:${rpcPort}`, chainId: "dev", keysHome: keys, gnokey: join(process.env["HOME"] ?? "", "go/bin/gnokey") };
  await installMockWallet(page, env, player("dot"));
  await page.goto("/room/commons");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Play as mock" }).click();
  await expect(page.locator(".prompt-label")).toContainText("dot@commons");
  await expect(page.locator("#here")).toContainText("cyrus");

  // cyrus wishes, from his own key: dot's terminal hears it live
  await mustCall(env, "cyrus", "Do", ["wish"], { gas: 80_000_000 });
  const live = page.locator(".ln-narration.ln-live").filter({ hasText: `cyrus ${WISH_ECHO}` });
  await expect(live).toHaveCount(1, { timeout: 20_000 });
  await expect(live.locator("button, a, img")).toHaveCount(0);

  // dot wishes: dot reads the fountain's answer, and never hears the room tell it back
  await type(page, "wish");
  await expect(page.locator(".ln-echo").filter({ hasText: "wish" }).last().locator(".receipt")).toContainText(/GNOT/, { timeout: 30_000 });
  await page.waitForTimeout(2500); // a live poll or two
  await expect(page.locator(".ln-narration").filter({ hasText: `dot ${WISH_ECHO}` })).toHaveCount(0);
});
