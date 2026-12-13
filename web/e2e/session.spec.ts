// The real play path with Adena (docs/design-web.md §3.6–3.7, §4): a ghost
// walks, connects Adena (here a stand-in backed by a local key, see
// support/adena-mock.ts), joins and grants a play session in one approval,
// plays with the session key (no approvals), meets master-only verbs and
// refusals, renews after an outside revoke, and revokes. Local chain only.

import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";
import { join } from "node:path";
import type { AdenaMessage } from "@warren/session-signer";
import { type ChainEnv, WORLD, qeval, sendCoins } from "./support/chain.ts";
import { type AdenaMock, installAdenaMock } from "./support/adena-mock.ts";

const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
const rpc = `http://127.0.0.1:${rpcPort}`;

function env(): ChainEnv {
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  return { rpc, chainId: "dev", keysHome: keys, gnokey: join(process.env["HOME"] ?? "", "go/bin/gnokey") };
}

async function type(page: Page, line: string): Promise<void> {
  const input = page.locator("#command");
  await input.fill(line);
  await input.press("Enter");
}

/** Type a command and wait until its echo has a receipt (or a refusal line follows). */
async function play(page: Page, line: string): Promise<void> {
  const before = await page.locator(".ln-echo .receipt").count();
  await type(page, line);
  await expect.poll(() => page.locator(".ln-echo .receipt").count(), { timeout: 30_000 }).toBeGreaterThan(before);
}

const kinds = (msgs: readonly AdenaMessage[]): string[] => msgs.map((m) => (m.type === "/vm.m_call" ? `${m.value.func}(${m.value.args.join(",")})` : m.type));

async function connect(page: Page, adena: AdenaMock): Promise<void> {
  await sendCoins(env(), "test1", adena.address, 50_000_000);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Connect Adena" }).click();
}

test.describe.configure({ mode: "serial" });

test("ghost -> Adena -> join with a session -> play -> refusals -> renew -> revoke", async ({ page }) => {
  test.setTimeout(300_000);
  const adena = await installAdenaMock(page, { rpc, chainId: "dev" });

  // a ghost walks
  await page.goto("/room/threshold");
  await expect(page.locator(".plate-title")).toHaveText("The Threshold");
  await type(page, "n");
  await expect(page).toHaveURL(/\/room\/commons$/);
  await type(page, "s");
  await expect(page).toHaveURL(/\/room\/threshold$/);

  // connect: Adena does not know the local chain, so the page adds it and switches
  await connect(page, adena);
  const joinDialog = page.getByRole("dialog", { name: "Join the Warren" });
  await expect(joinDialog).toBeVisible();
  const methods = adena.calls.map((c) => c.method);
  expect(methods).toContain("AddNetwork");
  expect(methods).toContain("SwitchNetwork");
  expect(adena.contracts).toHaveLength(0);

  // join: the deposit and fee are shown before anything is signed
  await joinDialog.getByRole("textbox", { name: "Name" }).fill("wren");
  await expect(joinDialog.locator(".field-ok")).toContainText(/Free to take\..*deposit/i);
  await expect(joinDialog).toContainText("AllowPaths");
  await joinDialog.getByRole("button", { name: "Join and start a play session" }).click();
  await expect(joinDialog).toBeHidden({ timeout: 30_000 });

  // one approval: Join and the session grant together
  expect(adena.contracts).toHaveLength(1);
  const first = adena.contracts.at(0);
  if (!first) throw new Error("no approval");
  expect(first.answer).toBe("TRANSACTION_SUCCESS");
  expect(kinds(first.messages)).toEqual(["Join(wren)", "/auth.m_create_session"]);
  const joinMsg = first.messages.at(0);
  const grantMsg = first.messages.at(1);
  if (joinMsg?.type !== "/vm.m_call" || grantMsg?.type !== "/auth.m_create_session") throw new Error("not Join + grant");
  expect(joinMsg.value.max_deposit).toBe("500000ugnot");
  expect(joinMsg.value.send).toBe("");
  expect(grantMsg.value.allow_paths).toEqual([`vm/exec:${WORLD}`]);
  expect(grantMsg.value.spend_limit).toBe("5000000ugnot");
  expect(grantMsg.value.spend_period).toBe("86400");
  expect(first.networkInfo?.chainId).toBe("dev");

  const chip = page.locator(".chip");
  await expect(chip).toContainText(/5 GNOT left today/);
  await expect(chip).toContainText("wren");
  // a newcomer arrives in the spawn, the commons
  await expect(page.locator(".prompt-label")).toContainText("wren@commons");
  await expect(page).toHaveURL(/\/room\/commons$/, { timeout: 30_000 });

  // the session plays: look, talk, move, say; no more approvals
  await play(page, "look");
  await play(page, ":stretches");
  await play(page, "say Hello from a session key.");
  await expect(page.getByRole("log")).toContainText("Hello from a session key.");
  await play(page, "s");
  await expect(page).toHaveURL(/\/room\/threshold$/, { timeout: 30_000 });
  await play(page, "e");
  await expect(page).toHaveURL(/\/room\/library$/, { timeout: 30_000 });
  // a room verb: the riddle hands over a feather
  await play(page, "answer star");
  await expect.poll(() => qeval(rpc, 'PlayerJSON("wren")'), { timeout: 15_000 }).toContain("feather");
  expect(adena.contracts).toHaveLength(1);
  // the chip counts the session's spending down
  await expect(chip).toContainText(/[0-4]\.\d+ GNOT left today/, { timeout: 30_000 });

  // a master-only verb goes through Adena, and the terminal says why
  await type(page, "drop feather");
  await expect(page.locator(".ln").filter({ hasText: "Needs your wallet" }).last()).toContainText("give and drop need your main key");
  await expect.poll(() => adena.approvals(), { timeout: 30_000 }).toBe(2);
  expect(kinds(adena.contracts.at(1)?.messages ?? [])).toEqual(["Do(drop feather)"]);
  await expect(page.locator(".ln-echo").filter({ hasText: "drop feather" }).locator(".receipt")).toContainText("main key", { timeout: 30_000 });

  // the room verb with a scene change, by session again (the lab is a portal off the portal hall)
  await play(page, "w");
  await play(page, "s");
  await play(page, "e");
  await expect(page).toHaveURL(/\/room\/lab$/, { timeout: 30_000 });
  await play(page, "pull lever");
  await expect(page.getByRole("log")).toContainText("The chest springs open.");

  // an error case: a command that would store more than the deposit cap is refused before signing
  await play(page, "w");
  await play(page, "w");
  await expect(page).toHaveURL(/\/room\/hog$/, { timeout: 30_000 });
  await type(page, "hoard");
  await expect(page.locator(".ln-error").last()).toContainText("over the 0.5 GNOT cap", { timeout: 30_000 });
  expect(adena.contracts).toHaveLength(2);

  // a session revoked elsewhere: the next command says so and offers to renew
  const key = adena.granted.at(0);
  if (!key) throw new Error("no granted key");
  await adena.revokeOutOfBand(key);
  await type(page, "look");
  await expect(page.locator(".ln-error").last()).toContainText(/revoked|isn't active/, { timeout: 30_000 });
  const renew = page.locator(".ln-hint").last().getByRole("button", { name: /Renew the play session/ });
  await expect(renew).toBeVisible();
  expect(adena.contracts).toHaveLength(2);
  await renew.click();
  const grantDialog = page.getByRole("dialog", { name: /play session/ });
  await expect(grantDialog).toBeVisible();
  await grantDialog.getByRole("button", { name: "Approve in Adena" }).click();
  await expect(grantDialog).toBeHidden({ timeout: 30_000 });
  expect(kinds(adena.contracts.at(2)?.messages ?? [])).toEqual(["/auth.m_create_session"]);
  await expect(chip).toContainText(/5 GNOT left today/);
  await play(page, "e");
  await expect(page).toHaveURL(/\/room\/portalhall$/, { timeout: 30_000 });
  expect(adena.contracts).toHaveLength(3);

  // revoke from the session panel: one approval, then commands stop without asking
  await chip.click();
  const panel = page.getByRole("dialog", { name: "Your session" });
  await expect(panel.getByTestId("session-left")).toContainText("of 5 GNOT");
  await panel.getByRole("button", { name: "Revoke" }).click();
  await expect(panel.getByTestId("session-state")).toContainText(/No play session/i, { timeout: 30_000 });
  expect(kinds(adena.contracts.at(3)?.messages ?? [])).toEqual(["/auth.m_revoke_session"]);
  await panel.getByRole("button", { name: "Close" }).click();
  await type(page, "look");
  await expect(page.locator(".ln-error").last()).toContainText("isn't active, so nothing was sent");
  expect(adena.contracts).toHaveLength(4);
});

async function joinAs(page: Page, adena: AdenaMock, name: string): Promise<void> {
  await page.goto("/room/threshold");
  await connect(page, adena);
  const joinDialog = page.getByRole("dialog", { name: "Join the Warren" });
  await joinDialog.getByRole("textbox", { name: "Name" }).fill(name);
  await expect(joinDialog.locator(".field-ok")).toContainText("Free to take.");
  await joinDialog.getByRole("button", { name: "Join and start a play session" }).click();
  await expect(joinDialog).toBeHidden({ timeout: 30_000 });
}

test("an expired session: the chip says so, commands stop, one approval renews it", async ({ page }) => {
  test.setTimeout(120_000);
  const adena = await installAdenaMock(page, { rpc, chainId: "dev" });
  // inside Warren's one-minute margin, so it counts as expired as soon as it lands
  adena.grantExpiresIn = 30;
  await joinAs(page, adena, "ivy");
  const chip = page.locator(".chip");
  await expect(chip).toContainText("Session expired");
  await type(page, "look");
  await expect(page.locator(".ln-error").last()).toContainText("isn't active, so nothing was sent");
  expect(adena.contracts).toHaveLength(1);

  adena.grantExpiresIn = null;
  await page.locator(".ln-hint").last().getByRole("button", { name: /Renew the play session/ }).click();
  const grantDialog = page.getByRole("dialog", { name: /play session/ });
  await expect(grantDialog).toContainText("Your play session expired.");
  await grantDialog.getByRole("button", { name: "Approve in Adena" }).click();
  await expect(grantDialog).toBeHidden({ timeout: 30_000 });
  // the expired key is revoked in the same approval
  expect(kinds(adena.contracts.at(1)?.messages ?? [])).toEqual(["/auth.m_revoke_session", "/auth.m_create_session"]);
  await expect(chip).toContainText(/5 GNOT left today/);
  await play(page, "look");
  expect(adena.contracts).toHaveLength(2);
});

test("an Adena too old for sessions: Join alone, then one approval per command", async ({ page }) => {
  test.setTimeout(120_000);
  const adena = await installAdenaMock(page, { rpc, chainId: "dev" });
  adena.mode = "old";
  await joinAs(page, adena, "oak");
  expect(adena.contracts.map((c) => c.answer)).toEqual(["UNSUPPORTED_TYPE", "TRANSACTION_SUCCESS", "UNSUPPORTED_TYPE"]);
  expect(kinds(adena.contracts.at(1)?.messages ?? [])).toEqual(["Join(oak)"]);
  await expect(page.locator(".chip")).toContainText("Wallet mode");
  await type(page, "look");
  // the receipt says where the approval is while Adena asks
  await expect(page.locator(".ln-echo").last().locator(".receipt")).toContainText(/approve in Adena|main key/);
  await expect.poll(() => adena.approvals(), { timeout: 30_000 }).toBe(2);
  await expect(page.locator(".ln-echo").last().locator(".receipt")).toContainText("main key", { timeout: 30_000 });
});

test("the play dialogs have no serious accessibility violations", async ({ page }) => {
  test.setTimeout(120_000);
  const check = async (): Promise<void> => {
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
  };
  const adena = await installAdenaMock(page, { rpc, chainId: "dev" });
  await page.goto("/room/threshold");
  await connect(page, adena);
  const joinDialog = page.getByRole("dialog", { name: "Join the Warren" });
  await joinDialog.getByRole("textbox", { name: "Name" }).fill("fern");
  await expect(joinDialog.locator(".field-ok")).toBeVisible();
  await joinDialog.getByText("What Adena will show").click();
  await check();
  await joinDialog.getByRole("button", { name: "Join and start a play session" }).click();
  await expect(joinDialog).toBeHidden({ timeout: 30_000 });
  await page.locator(".chip").click();
  const panel = page.getByRole("dialog", { name: "Your session" });
  await panel.getByText("Raw grant").click();
  await panel.getByText("Leave the Warren").click();
  await check();
  await panel.getByRole("button", { name: "Renew" }).click();
  await expect(page.getByRole("dialog", { name: "Renew your play session" })).toBeVisible();
  await check();
});
