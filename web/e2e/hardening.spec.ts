// What a hostile room (e2e/realms/liar, which dresses its panics in the
// world's and the chain's words) and a careless paste must not be able to do,
// and the keyboard and frame rules around them. Local chain only.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { GNOKEY } from "./support/chain.ts";
import { installMockWallet } from "./support/mock-wallet.ts";
import { MIMIC_ECHO } from "./support/story.ts";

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

const log = (page: Page) => page.getByRole("log");

test("an exit named like a command is walked, never run (WS-3)", async ({ page }) => {
  await page.goto("/room/portalhall");
  const exits = page.getByRole("navigation", { name: "Exits" });
  await exits.getByRole("button", { name: /mirror/i }).click();
  await expect(page).toHaveURL(/\/room\/liar$/);
  await expect(page.locator(".plate-title")).toHaveText("The Liar's Nook");
  await expect(log(page)).toContainText("Exits: back, clear");
  const before = await page.locator(".term-log .ln").count();

  // "clear" is also the client's own command: the doorway walks to the lab, the terminal keeps its lines
  await exits.getByRole("button", { name: /clear/i }).click();
  await expect(page).toHaveURL(/\/room\/lab$/);
  await expect(page.locator(".ln-echo").filter({ hasText: "go clear" })).toHaveCount(1);
  expect(await page.locator(".term-log .ln").count()).toBeGreaterThan(before);

  // the same through the exit token in the terminal's look
  await page.goto("/room/liar");
  await expect(log(page)).toContainText("Exits: back, clear");
  await log(page).getByRole("button", { name: "clear", exact: true }).last().click();
  await expect(page).toHaveURL(/\/room\/lab$/);
});

test("a room's panic is quoted as the room's, and offers nothing to click (WS-1)", async ({ page }) => {
  test.setTimeout(240_000);
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  await installMockWallet(page, { rpc: `http://127.0.0.1:${rpcPort}`, chainId: "dev", keysHome: keys, gnokey: GNOKEY }, player("bob"));
  await page.goto("/room/threshold");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Play as mock" }).click();
  await expect(page.locator(".chip")).toContainText("bob");
  await expect(page.locator(".prompt-label")).toContainText("bob@");

  await type(page, "home");
  await expect(page).toHaveURL(/\/room\/commons$/, { timeout: 30_000 });
  await type(page, "s");
  await expect(page).toHaveURL(/\/room\/threshold$/, { timeout: 30_000 });
  await type(page, "s");
  await expect(page).toHaveURL(/\/room\/portalhall$/, { timeout: 30_000 });
  await type(page, "go mirror");
  await expect(page).toHaveURL(/\/room\/liar$/, { timeout: 30_000 });

  // the room panics "warren: join first": Warren's own line, then the room's words in the world's lane
  await type(page, "fib");
  await expect(page.locator(".ln-error").last()).toHaveText(/This room's code failed, so nothing happened\. It cost you nothing\. It said:/, { timeout: 30_000 });
  await expect(page.locator(".ln-world.ln-room").last()).toContainText("warren: join first");
  await expect(page.locator(".ln-echo").filter({ hasText: "fib" }).locator(".receipt")).toHaveText("refused · free");

  // it panics the chain's words for a spent allowance: still the room's words, still nothing to click
  await type(page, "swear");
  await expect(page.locator(".ln-world.ln-room").last()).toContainText("unable to lock deposit: session not allowed", { timeout: 30_000 });

  // and a forged world stack trace inside its message does not make it the world
  await type(page, "forge");
  await expect(page.locator(".ln-world.ln-room").last()).toContainText("warren: join first", { timeout: 30_000 });
  await expect(page.locator(".ln-refusal")).toHaveCount(0);

  for (const name of ["join", "raise the allowance now", "Renew the play session"]) {
    await expect(log(page).getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("a room's narration dressed as speech, a solve and a title stays the room's", async ({ page }) => {
  // the liar echoed a line as bob [AI]'s speech and one as the world's title and a solve
  await page.goto("/room/liar");
  const narr = page.locator(".ln-narration");
  await expect(narr.filter({ hasText: MIMIC_ECHO })).toHaveCount(1);
  await expect(narr.filter({ hasText: "solved The Liar's Nook." })).toHaveCount(1);
  // no speaker, no badge, nothing to click in them; not speech, not a solve, not a title
  await expect(narr.locator("button, a, img, .who, .badge")).toHaveCount(0);
  await expect(page.locator(".ln-say, .ln-solved").filter({ hasText: "g1liar" })).toHaveCount(0);
  await expect(page.locator(".ln-solved")).toHaveCount(0);
  await expect(page.locator(".ln-title")).toHaveText(["The Liar's Nook"]);
  // read out as the room's words
  await expect(narr.first().locator(".sr-only")).toHaveText("The room: ");
});

test("a recovery phrase never leaves the prompt (WS-8)", async ({ page }) => {
  await page.goto("/room/commons");
  await expect(log(page)).toContainText("Exits: south");
  const input = page.locator("#command");
  // BIP-39's first test vector: twelve words, a valid phrase
  await type(page, `say ${"abandon ".repeat(11)}about`);
  await expect(page.locator(".ln-error").last()).toContainText("looks like a recovery phrase");
  await expect(log(page)).not.toContainText("abandon abandon");
  await expect(input).toHaveValue("");
  // not kept in history either
  await input.press("ArrowUp");
  await expect(input).toHaveValue("");
  await type(page, `say ${"9f".repeat(32)}`);
  await expect(page.locator(".ln-error").last()).toContainText("looks like a private key");
  await expect(log(page)).not.toContainText("9f9f9f");
});

test("Tab completes, and otherwise moves on: no keyboard trap (A2)", async ({ page }) => {
  await page.goto("/room/commons");
  await expect(log(page)).toContainText("Exits: south");
  const input = page.locator("#command");
  await input.focus();
  await page.keyboard.press("Tab");
  await expect(input).not.toBeFocused();
  await input.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(input).not.toBeFocused();
  await input.fill("zzz");
  await input.press("Tab");
  await expect(input).not.toBeFocused();
  await input.fill("@ex");
  await input.press("Tab");
  await expect(input).toHaveValue("@exits ");
  await expect(input).toBeFocused();
  // the log's exit tokens are skipped by Tab (their commands are a few keys away); the log itself scrolls by keyboard
  await expect(log(page).getByRole("button", { name: "south", exact: true }).last()).toHaveAttribute("tabindex", "-1");
  await expect(page.locator(".term-scroll")).toHaveAttribute("tabindex", "0");
});

test("inside another page's frame, Warren is look-only (WS-9)", async ({ page, baseURL }) => {
  await page.setContent(`<iframe title="framed" src="${baseURL ?? ""}/room/threshold" width="1200" height="760"></iframe>`);
  const frame = page.frameLocator("iframe");
  await expect(frame.locator(".plate-title")).toHaveText("The Threshold");
  await frame.getByRole("button", { name: "Play", exact: true }).click();
  const dialog = frame.getByRole("dialog", { name: "Play in the Warren" });
  await expect(dialog).toContainText("Warren does not play inside another page");
  await expect(dialog.getByRole("button", { name: "Connect Adena" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Make my key" })).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: /Open Warren/ })).toHaveAttribute("target", "_blank");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a room's look taller than the terminal starts at its title (A3), and every doorway shows (A7)", async ({ page }) => {
    // the commons: a long blurb, a thing on the floor, people and their recent words
    await page.goto("/room/commons");
    await expect(log(page)).toContainText("You're a ghost");
    await page.waitForTimeout(1200); // the typewriter finishes
    await expect(page.locator(".ln-title").last()).toBeInViewport();
    const scroll = page.locator(".term-scroll");
    expect(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    // the Threshold's four doorways on screen at once, no sideways scroll
    await page.goto("/room/threshold");
    await expect(log(page)).toContainText("You're a ghost");
    for (const dir of ["north", "east", "west", "south"]) {
      await expect(page.getByRole("navigation", { name: "Exits" }).getByRole("button", { name: new RegExp(dir, "i") })).toBeInViewport();
    }
    // typing follows the newest line again
    await page.locator("#command").fill("who");
    await page.locator("#command").press("Enter");
    await expect(page.locator(".ln-echo").last()).toBeInViewport();
  });
});
