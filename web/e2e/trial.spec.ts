// The ghost trial (docs/design-web.md §1.3) against the seeded local chain:
// a visitor with no wallet types a room's verb and the room's deployed code
// answers a simulated guest, each line labelled as simulated and not saved.
// These tests open the second app server, built with the trial account that
// the global setup funds (e2e/support/trial.ts), except the last, which
// checks that the app as every other spec runs it, with no trial account,
// still nudges.

import { readFileSync } from "node:fs";
import { type Page, type Request, expect, test } from "@playwright/test";
import { accountOf, qeval } from "./support/chain.ts";
import { TRIAL_ADDRESS, TRIAL_APP_URL } from "./support/trial.ts";

const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
const rpc = `http://127.0.0.1:${rpcPort}`;
/**
 * The nudge as the app words it (GHOST_NUDGE in src/command/ghost.ts), read
 * from the source: importing it would load the app's network config, which
 * needs Vite.
 */
const NUDGE = /export const GHOST_NUDGE = "([^"]+)";/u.exec(readFileSync(new URL("../src/command/ghost.ts", import.meta.url), "utf8"))?.[1]
  ?? "(GHOST_NUDGE not found in src/command/ghost.ts)";
const LABEL = "trial · simulated · not saved";

async function type(page: Page, line: string): Promise<void> {
  const input = page.locator("#command");
  await input.fill(line);
  await input.press("Enter");
}

const log = (page: Page) => page.getByRole("log");
/** The echo of the last command typed exactly as `text`. */
const echo = (page: Page, text: string) => page.locator(".ln-echo").filter({ has: page.getByText(text, { exact: true }) }).last();
/** The newest hint's words (without the screen reader's "Hint:"). */
const lastHint = (page: Page) => page.locator(".ln-hint .body").last();
/** The trial's own lines, as the page draws them. */
const trialLines = (page: Page) => page.locator(".term-log li.ln-trial:not(.ln-echo)");

/** JSON-RPC calls the page made, by ABCI path. */
function rpcPaths(page: Page): string[] {
  const paths: string[] = [];
  page.on("request", (r: Request) => {
    if (!r.url().startsWith(rpc) || r.method() !== "POST") return;
    const body = JSON.parse(r.postData() ?? "{}") as { params?: { path?: string } };
    paths.push(body.params?.path ?? "");
  });
  return paths;
}

/** Modules the dev server sent, by path: the trial's code must not be among them at first paint. */
function modules(page: Page): string[] {
  const got: string[] = [];
  page.on("request", (r: Request) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/src/")) got.push(u.pathname);
  });
  return got;
}
const trialCode = (paths: readonly string[]): string[] => paths.filter((p) => /\/src\/(terminal\/trialRun|play\/)/u.test(p));

async function ghostAt(page: Page, slug: string): Promise<void> {
  await page.goto(`${TRIAL_APP_URL}/room/${slug}`);
  await expect(log(page)).toContainText("You're a ghost");
  await expect(page.locator(".prompt-label")).toContainText(`ghost@${slug}`);
}

test.beforeEach(({ page }) => {
  page.on("dialog", (d) => { throw new Error(`unexpected dialog: ${d.message()}`); });
});

test("a ghost talks to the Warden: the room's code answers, labelled, and nothing is saved", async ({ page }) => {
  const before = await accountOf(rpc, TRIAL_ADDRESS);
  const players = (JSON.parse(await qeval(rpc, "WorldJSON()")) as { players: number }).players;
  const loaded = modules(page);
  const paths = rpcPaths(page);
  await ghostAt(page, "commons");
  // the ghost's own look: the saved commons, a feather on its floor
  await expect(log(page)).toContainText("You see: silver feather.");
  // nothing of the trial loads, or asks the chain, before a command needs it
  expect(trialCode(loaded)).toEqual([]);
  expect(paths.filter((p) => p === ".app/simulate" || p.startsWith("auth/accounts/"))).toEqual([]);

  await type(page, "talk to warden");
  await expect(echo(page, "talk to warden").locator(".receipt")).toHaveText(`${LABEL} · 1 of 20`);
  const reply = trialLines(page).filter({ hasText: "The Warden looks up from a ledger thick with names." });
  await expect(reply).toHaveCount(1);
  await expect(reply.locator(".trial-tag")).toHaveText("trial · not saved");
  await expect(trialLines(page).filter({ hasText: "this room's own code answers a simulated guest" })).toHaveCount(1);
  expect(trialCode(loaded).length).toBeGreaterThan(0);
  expect(paths).toContain(".app/simulate");

  // the conversation carries from one command to the next
  await type(page, "choose 2");
  await expect(echo(page, "choose 2").locator(".receipt")).toHaveText(`${LABEL} · 2 of 20`);
  await expect(trialLines(page).filter({ hasText: "The Star Chart is the Warren's first puzzle." })).toHaveCount(1);

  // the guest takes the feather; its look, which goes to the trial while it stands here, is the simulated commons
  await type(page, "take feather");
  await expect(trialLines(page).filter({ hasText: "You take the silver feather." })).toHaveCount(1);
  await type(page, "look");
  await expect(echo(page, "look").locator(".receipt")).toHaveText(`${LABEL} · 4 of 20`);
  await expect(trialLines(page).filter({ hasText: "Exits: south" })).toHaveCount(1);
  await expect(trialLines(page).filter({ hasText: "You see:" })).toHaveCount(0);

  // what needs the main key is refused in one sentence, and costs nothing
  await type(page, "drop feather");
  await expect(log(page)).toContainText("A trial can't drop: that needs a player's own main key, so type play to join.");
  await type(page, "i");
  await expect(echo(page, "i").locator(".receipt")).toHaveText(`${LABEL} · 5 of 20`);
  await expect(trialLines(page).filter({ hasText: "You carry: silver feather" })).toHaveCount(1);

  // the chain kept none of it: the feather is still on the floor, no guest joined, the account is untouched
  const floor = (JSON.parse(await qeval(rpc, 'RoomJSON("commons")')) as { floor: { name: string }[] }).floor.map((i) => i.name);
  expect(floor).toContain("silver feather");
  expect((JSON.parse(await qeval(rpc, "WorldJSON()")) as { players: number }).players).toBe(players);
  expect(await accountOf(rpc, TRIAL_ADDRESS)).toEqual(before);
});

test("the guest walks to the ghost, solves the riddle, and keeps nothing", async ({ page }) => {
  await ghostAt(page, "commons");
  await type(page, "s");
  await expect(page).toHaveURL(/\/room\/threshold$/);
  await type(page, "e");
  await expect(page).toHaveURL(/\/room\/library$/);
  await type(page, "read riddle");
  await expect(trialLines(page).filter({ hasText: "Your trial guest walked here first: south, east." })).toHaveCount(1);
  await expect(trialLines(page).filter({ hasText: "The book on the lectern reads:" })).toHaveCount(1);
  await type(page, "answer star");
  await expect(trialLines(page).filter({ hasText: "a silver feather lies across the page" })).toHaveCount(1);
  await expect(trialLines(page).filter({ hasText: "In a trial nothing is kept, the silver feather included" })).toHaveCount(1);
  await expect(echo(page, "answer star").locator(".receipt")).toHaveText(`${LABEL} · 2 of 20`);
  // the guest walked no further: the next command runs where it stands
  await type(page, "i");
  await expect(trialLines(page).filter({ hasText: "You carry: silver feather (feather, from The Lamplit Library)." })).toHaveCount(1);
  await expect(trialLines(page).filter({ hasText: "walked here first" })).toHaveCount(1);
});

test("a gated door stops the guest in the room's own words, while the ghost stands past it", async ({ page }) => {
  await ghostAt(page, "library");
  // a ghost may climb the ladder; a guest without the tinker's lens may not
  await type(page, "u");
  await expect(page).toHaveURL(/\/room\/observatory$/);
  await type(page, "look at telescope");
  await expect(trialLines(page).filter({ hasText: "Your trial guest was stopped on the way here:" })).toHaveCount(1);
  const note = trialLines(page).filter({ hasText: "A note on the bottom rung stops you:" });
  await expect(note).toHaveCount(1);
  await expect(note).toContainText("Bring a lens of your own, or do not climb.");
  await expect(note).toHaveClass(/ln-refusal/u);
  await expect(trialLines(page).filter({ hasText: "It stands in The Lamplit Library, so this room's code did not run." })).toHaveCount(1);
  await expect(echo(page, "look at telescope").locator(".receipt")).toHaveText(`${LABEL} · 1 of 20`);
  await expect(page).toHaveURL(/\/room\/observatory$/);
  // the ghost's own look here is still the ghost's
  await type(page, "look");
  await expect(echo(page, "look").locator(".receipt")).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the label heads each run of trial lines on a row of its own, and the reply keeps the line's width", async ({ page }) => {
    await ghostAt(page, "commons");
    await type(page, "talk to warden");
    await expect(echo(page, "talk to warden").locator(".receipt")).toHaveText(`${LABEL} · 1 of 20`);
    await expect(echo(page, "talk to warden").locator(".receipt")).toBeVisible();
    const reply = trialLines(page).filter({ hasText: "The Warden looks up from a ledger thick with names." });
    await expect(reply).toHaveCount(1);
    // the run's first line (the banner) shows the tag, above its text
    // both boxes in one frame: the log scrolls as the reply's lines arrive, so two reads could see it at two scroll positions
    const first = trialLines(page).first();
    const at = await first.evaluate((el) => {
      const tag = el.querySelector(".trial-tag")?.getBoundingClientRect();
      const text = el.querySelector(".body")?.getBoundingClientRect();
      return { tagWidth: tag?.width ?? 0, tagBottom: tag?.bottom ?? Infinity, textTop: text?.top ?? 0 };
    });
    expect(at.tagWidth).toBeGreaterThan(20);
    expect(at.tagBottom).toBeLessThanOrEqual(at.textTop + 1);
    // later lines of the run: the text has the line's width; the tag is still there for screen readers
    const line = await reply.boundingBox();
    const body = await reply.locator(".body").boundingBox();
    expect(body?.width ?? 0).toBeGreaterThan((line?.width ?? 0) * 0.85);
    expect((await reply.locator(".trial-tag").boundingBox())?.width ?? 0).toBeLessThanOrEqual(1);
    await expect(reply.locator(".trial-tag")).toHaveText("trial · not saved");
  });
});

test("the trial stops at 20 commands, then the nudge", async ({ page }) => {
  test.setTimeout(120_000);
  await ghostAt(page, "commons");
  for (let i = 1; i <= 20; i++) {
    await type(page, "inventory");
    await expect(page.locator(".ln-echo").last().locator(".receipt")).toHaveText(`${LABEL} · ${String(i)} of 20`);
  }
  await type(page, "inventory");
  await expect(log(page)).toContainText("That was the trial: 20 commands, none of them saved.");
  await expect(lastHint(page)).toHaveText(NUDGE);
  await expect(page.locator(".ln-echo").last().locator(".receipt")).toHaveCount(0);
  // said once; after that, only the nudge
  await type(page, "talk to warden");
  await expect(lastHint(page)).toHaveText(NUDGE);
  await expect(page.locator(".ln-system").filter({ hasText: "That was the trial" })).toHaveCount(1);
  await expect(page.locator(".ln-echo").last().locator(".receipt")).toHaveCount(0);
});

test.describe("it fails closed to the nudge", () => {
  test("with the RPC blocked", async ({ page }) => {
    await ghostAt(page, "commons");
    await page.route(`${rpc}/**`, (route) => route.abort());
    await type(page, "talk to warden");
    await expect(lastHint(page)).toHaveText(NUDGE);
    await expect(echo(page, "talk to warden").locator(".dots")).toHaveCount(0);
    await expect(trialLines(page)).toHaveCount(0);
    await expect(page.locator(".ln-error")).toHaveCount(0);
  });

  test("when the node refuses simulations (rate limited) part way", async ({ page }) => {
    await ghostAt(page, "commons");
    await type(page, "talk to warden");
    await expect(echo(page, "talk to warden").locator(".receipt")).toHaveText(`${LABEL} · 1 of 20`);
    await page.route(`${rpc}/**`, async (route) => {
      if (route.request().postData()?.includes(".app/simulate") === true) await route.fulfill({ status: 429, body: "Too Many Requests" });
      else await route.continue();
    });
    await type(page, "choose 2");
    await expect(lastHint(page)).toHaveText(NUDGE);
    await expect(echo(page, "choose 2").locator(".receipt")).toHaveCount(0);
    await expect(trialLines(page).filter({ hasText: "The Star Chart is the Warren's first puzzle." })).toHaveCount(0);
  });

  test("when the trial account is short of funds, or missing", async ({ page }) => {
    let coins: string | null = "1ugnot";
    await page.route(`${rpc}/**`, async (route) => {
      const body = route.request().postData() ?? "";
      if (!body.includes(`auth/accounts/${TRIAL_ADDRESS}`)) {
        await route.continue();
        return;
      }
      const real = await route.fetch();
      const j = (await real.json()) as { result: { response: { ResponseBase: { Data: string | null } } } };
      const rb = j.result.response.ResponseBase;
      const acct = JSON.parse(Buffer.from(rb.Data ?? "", "base64").toString()) as { BaseAccount: { coins: string } };
      acct.BaseAccount.coins = coins ?? "";
      rb.Data = coins === null ? null : Buffer.from(JSON.stringify(acct)).toString("base64");
      await route.fulfill({ response: real, json: j });
    });
    await ghostAt(page, "commons");
    await type(page, "talk to warden");
    await expect(lastHint(page)).toHaveText(NUDGE);
    await expect(trialLines(page)).toHaveCount(0);
    // a fresh page opens the trial again: now with no account at all
    coins = null;
    await ghostAt(page, "commons");
    await type(page, "talk to warden");
    await expect(lastHint(page)).toHaveText(NUDGE);
    await expect(trialLines(page)).toHaveCount(0);
  });
});

test("with no trial account set, a ghost is nudged as before and nothing is simulated", async ({ page }) => {
  // the app every other spec runs: built without VITE_WARREN_TRIAL_ADDRESS
  const loaded = modules(page);
  const paths = rpcPaths(page);
  await page.goto("/room/commons");
  await expect(log(page)).toContainText("You're a ghost");
  await type(page, "talk to warden");
  await expect(lastHint(page)).toHaveText(NUDGE);
  await type(page, "give feather to ada");
  await expect(lastHint(page)).toHaveText(NUDGE);
  await page.waitForTimeout(500);
  expect(trialCode(loaded)).toEqual([]);
  expect(paths).not.toContain(".app/simulate");
  await expect(page.locator(".ln-trial")).toHaveCount(0);
});
