// A first visitor's minute, on each kind of build: a network where the world
// is not open yet, a network that needs a wallet (mainnet, with its testnet
// twin), the Onyx build's note of the code it runs, the Threshold's panel,
// the terminal's height and the Warden's options as buttons.
//
// The dev server reads the local chain whatever the network: ?net=mainnet and
// ?net=onyx give that network's words and rules (labels, wallet, twin) over
// local data. playwright.config.ts sets VITE_WARREN_TWIN_URL.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { installAdenaMock } from "./support/adena-mock.ts";
import { GNOKEY, sendCoins } from "./support/chain.ts";
import { installMockWallet } from "./support/mock-wallet.ts";

const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
const rpc = `http://127.0.0.1:${rpcPort}`;
const TWIN = "https://twin.invalid/";

function player(name: string): { key: string; address: string } {
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  const all = JSON.parse(readFileSync(join(keys, "players.json"), "utf8")) as { name: string; key: string; address: string }[];
  const p = all.find((x) => x.name === name);
  if (!p) throw new Error(`no seeded player ${name}`);
  return p;
}

/**
 * At `width`, nothing in the top bar runs past the window or out of its own
 * box (the counts and the wordmark hide what does not fit on purpose), and
 * the page does not scroll sideways once the scene has fitted itself to the
 * new width (it does so on its next resize callback).
 */
async function barFits(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  const at = String(width);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: at }).toBeLessThanOrEqual(width);
  const bar = await page.locator(".topbar").evaluate((el) => {
    const shown = [...el.children].filter((c) => getComputedStyle(c).display !== "none");
    return {
      right: Math.max(...shown.map((c) => c.getBoundingClientRect().right)),
      spill: shown.filter((c) => !c.matches(".counts, .wordmark") && c.scrollWidth > c.clientWidth + 1).map((c) => c.className),
      lantern: (el.querySelector(".wordmark")?.clientWidth ?? 0) >= (el.querySelector(".wordmark-icon")?.getBoundingClientRect().width ?? 1),
    };
  });
  expect(bar.right, at).toBeLessThanOrEqual(width);
  expect(bar.spill, at).toEqual([]);
  expect(bar.lantern, at).toBe(true);
}

async function type(page: Page, line: string): Promise<void> {
  const input = page.locator("#command");
  await input.fill(line);
  await input.press("Enter");
}

test("a network without the world: every page says it is not open yet, the same way", async ({ page }) => {
  // the world realm missing, as on mainnet before the launch (vm/qeval answers InvalidPkgPathError)
  await page.route(`${rpc}/**`, (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { response: { ResponseBase: { Error: { "@type": "/vm.InvalidPkgPathError" }, Data: null, Log: "package not found" }, Height: "0" } } }),
  }));
  for (const path of ["/", "/room/commons", "/map", "/player/ada"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "The Warren isn't open on Local dev yet" }), path).toBeVisible();
    await expect(page.getByText(/Can't reach/), path).toHaveCount(0);
    await expect(page.getByText("Loading the directory…"), path).toHaveCount(0);
    // the twin is for a network that needs a wallet; this one does not
    await expect(page.getByRole("link", { name: "Play on the testnet" }), path).toHaveCount(0);
  }
  await page.goto("/room/commons?net=mainnet");
  await expect(page.getByRole("heading", { name: "The Warren isn't open on gno.land mainnet yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Play on the testnet" })).toHaveAttribute("href", TWIN);
});

test("mainnet: the join hint names a wallet and GNOT, and a visitor without Adena is offered the testnet twin first", async ({ page }) => {
  await page.goto("/room/commons?net=mainnet");
  await expect(page.locator(".net")).toContainText("gno.land mainnet");
  await expect(page.locator(".net-code")).toHaveCount(0);
  const hint = page.locator(".ln-hint").filter({ hasText: "You're a ghost" });
  await expect(hint).toContainText("Type play to join (with Adena and GNOT on gno.land mainnet), or play free on the testnet.");
  await expect(hint).not.toContainText("testnet, free");
  await expect(hint.getByRole("link", { name: "play free on the testnet" })).toHaveAttribute("href", TWIN);

  // no window.adena here, as in a phone's browser
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Play in the Warren" });
  const choices = dialog.locator(".choice h3");
  await expect(choices.first()).toHaveText("Play free on the testnet");
  await expect(dialog.getByRole("link", { name: "Play on the testnet" })).toHaveAttribute("href", `${TWIN}room/commons`);
  await expect(dialog.getByRole("link", { name: /Install Adena/ })).toBeVisible();
  // real GNOT: no throwaway key
  await expect(dialog.getByRole("button", { name: "Make my key" })).toHaveCount(0);
});

test("mainnet: an Adena account short of GNOT is told what a Join needs on it, and offered the testnet twin", async ({ page }) => {
  // 0.3 GNOT covers a Join's own cost (about 0.26) but not its simulation, which holds back up to 0.08 for gas
  // first: the dialog said "Something went wrong." with the Join button off and no way on
  const adena = await installAdenaMock(page, { rpc, chainId: "dev" });
  await sendCoins({ rpc, chainId: "dev", keysHome: process.env["WARREN_E2E_KEYS"] ?? "", gnokey: GNOKEY }, "test1", adena.address, 300_000);
  await page.goto("/room/commons?net=mainnet");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Connect Adena" }).click();
  const dialog = page.getByRole("dialog", { name: "Join the Warren" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("shortfall");
  const status = dialog.locator("#join-status");
  await expect(status).toContainText("This account holds 0.3 GNOT, and joining needs about 0.34 GNOT on it", { timeout: 30_000 });
  await expect(status).not.toContainText("Something went wrong");
  await expect(dialog.getByRole("button", { name: "Join and start a play session" })).toBeDisabled();
  await expect(dialog.getByRole("link", { name: "play free on the testnet" })).toHaveAttribute("href", `${TWIN}room/commons`);
  expect(adena.contracts).toHaveLength(0);
});

test("the testnet builds: the join hint says free, and only the Onyx build names the code its world runs", async ({ page }) => {
  await page.goto("/room/commons");
  await expect(page.locator(".ln-hint").filter({ hasText: "You're a ghost" })).toContainText("Type play to join (local chain, free).");
  await expect(page.locator(".net-code")).toHaveCount(0);

  await page.goto("/room/commons?net=onyx");
  await expect(page.locator(".ln-hint").filter({ hasText: "You're a ghost" })).toContainText("Type play to join (testnet, free).");
  await expect(page.locator(".net-code")).toHaveText("code 3b45dfc");
  // a touch screen shows no title, so the label links to why
  await expect(page.locator(".net-code")).toHaveAttribute("href", /#launch-transactions$/);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Play in the Warren" }).getByText("Play free on the testnet")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // the label never pushes the Play button off the top bar: on a small phone (the network's short
  // name), a tablet held upright, and the narrowest desktop layout
  for (const [width, short] of [[320, true], [360, true], [375, true], [768, false], [800, false], [1024, false]] as const) {
    await barFits(page, width);
    await expect(page.locator(short ? ".net-short" : ".net-long"), String(width)).toBeVisible();
    await expect(page.locator(".net-code"), String(width)).toBeVisible();
    await expect(page.getByRole("button", { name: "Play", exact: true }), String(width)).toBeVisible();
  }
  // and at 360 px the wordmark keeps its name beside them (it wraps out of sight only when short of room)
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.locator(".wordmark").evaluate((el) => {
    const text = el.querySelector(".wordmark-text")?.getBoundingClientRect();
    return text !== undefined && text.bottom <= el.getBoundingClientRect().bottom && text.right <= el.getBoundingClientRect().right;
  })).toBe(true);

  // a returning player's Continue button is wider than Play (here with the longest name there is):
  // the counts give way, the name shows from 1024 px, and the button keeps its room
  await page.evaluate(() => { localStorage.setItem("warren.burner.onyx-1", "abcdefghijklmnop"); });
  await page.reload();
  const go = page.getByRole("button", { name: "Continue playing as abcdefghijklmnop" });
  for (const width of [320, 360, 375, 768, 800, 1023, 1024, 1100]) {
    await barFits(page, width);
    expect((await go.innerText()).replace(/\s+/g, " ").trim(), String(width)).toBe(width >= 1024 ? "Continue as abcdefghijklmnop" : "Continue");
  }
  await page.evaluate(() => { localStorage.removeItem("warren.burner.onyx-1"); });
});

test("the Threshold, built into the world, has no code check and reads no package files", async ({ page }) => {
  const qfile: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().startsWith(rpc) && (r.postData() ?? "").includes('"path":"vm/qfile"')) qfile.push(r.postData() ?? "");
  });
  await page.goto("/room/threshold");
  const panel = page.locator("#room-info");
  await expect(panel.locator(".room-name")).toHaveText("The Threshold");
  await expect(panel).toContainText("Built into the world, with no package of its own to check.");
  await expect(panel).not.toContainText(/Code check/i);
  await page.waitForLoadState("networkidle");
  expect(qfile).toEqual([]);

  // a room with a package of its own is still checked
  await page.goto("/room/library");
  await expect(page.locator("#room-info .code-check")).toContainText("Code check: nothing found", { timeout: 30_000 });
  expect(qfile.length).toBeGreaterThan(0);
});

for (const dpr of [1, 2]) {
  test(`at 1280×800 (device scale ${String(dpr)}) the terminal holds a room's greeting`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr });
    const page = await ctx.newPage();
    try {
      for (const slug of ["commons", "threshold"]) {
        await page.goto(`/room/${slug}`);
        await expect(page.locator(".ln-hint").filter({ hasText: "You're a ghost" })).toBeVisible();
        await expect(page.locator(".scene-img").first()).toBeVisible();
        // the greeting: the room's look (its title down to its last line, before the room's recent
        // speech) and the ghost's hint fit the terminal together; the speech may scroll
        const fit = await page.locator(".term-scroll").evaluate((el) => {
          const lines = [...el.querySelectorAll<HTMLElement>(".term-log > li")];
          const title = lines.findLastIndex((l) => l.classList.contains("ln-title"));
          const look = (l: HTMLElement | undefined): boolean => l !== undefined && ["ln-prose", "ln-exits", "ln-items", "ln-people"].some((c) => l.classList.contains(c));
          let end = title;
          while (look(lines[end + 1])) end++;
          const box = (i: number): DOMRect | undefined => lines[i]?.getBoundingClientRect();
          const hint = lines.at(-1)?.getBoundingClientRect().height ?? 0;
          return { title, end, need: (box(end)?.bottom ?? 0) - (box(title)?.top ?? 0) + hint, h: el.clientHeight };
        });
        expect(fit.title, slug).toBeGreaterThanOrEqual(0);
        expect(fit.need, `${slug}: lines ${String(fit.title)} to ${String(fit.end)} and the hint in ${String(fit.h)} px`).toBeLessThanOrEqual(fit.h);
        // and the scene keeps at least twice its art's size (192 × 128)
        const scene = await page.locator(".scene-img").first().boundingBox();
        expect(scene?.height ?? 0, slug).toBeGreaterThanOrEqual(256);
      }
    } finally {
      await ctx.close();
    }
  });
}

test("the session chip keeps to the top bar at every width", async ({ page }) => {
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  await installMockWallet(page, { rpc, chainId: "dev", keysHome: keys, gnokey: GNOKEY }, player("fox"));
  await page.goto("/room/commons");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Play as mock" }).click();
  const chip = page.locator(".chip");
  await expect(chip).toContainText("fox");
  await expect(page.locator(".counts b").first()).toBeVisible();
  for (const width of [320, 360, 375, 768, 800, 1024, 1100, 1280]) {
    await barFits(page, width);
    await expect(chip.locator(".chip-name"), String(width)).toBeVisible();
  }
});

test("the Warden's options are buttons that choose them", async ({ page }) => {
  test.setTimeout(120_000);
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  await installMockWallet(page, { rpc, chainId: "dev", keysHome: keys, gnokey: GNOKEY }, player("fox"));
  await page.goto("/room/commons");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Play as mock" }).click();
  await expect(page.locator(".chip")).toContainText("fox");
  await type(page, "home");
  await expect(page).toHaveURL(/\/room\/commons$/, { timeout: 30_000 });

  await type(page, "talk to warden");
  const log = page.getByRole("log");
  const option = log.getByRole("button", { name: "[2]" }).last();
  await expect(option).toBeVisible({ timeout: 30_000 });
  await expect(option.locator("xpath=..")).toContainText("[2] Tell me about the Star Chart.");
  await option.click();
  await expect(page.locator(".ln-echo").last()).toContainText("choose 2");
  await expect(log).toContainText("You: Tell me about the Star Chart.", { timeout: 30_000 });
});
