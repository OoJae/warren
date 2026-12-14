// The Workshop (docs/design-web.md §1.3) against a local gnodev: a builder
// picks a template, the check passes, a burner key made in the page deploys
// it (simulated first, its cost shown), the room is on chain, the stewards
// list it, and the builder digs a way in from the Portal Hall in the page.
// Then every template, as the Workshop writes it, deployed from the page
// with a burner, the default one first: each registers, and only scenery is
// listed at once. Then the default template deployed with gnokey from the
// files and commands the page shows, and through Adena (the stand-in of
// support/adena-mock.ts). Local chain only.

import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIRST_TEMPLATE, TEMPLATES } from "../src/build/templates.ts";
import type { AdenaMessage } from "@warren/session-signer";
import { installAdenaMock } from "./support/adena-mock.ts";
import { type ChainEnv, GNOKEY, TEST1_ADDR, propose, qeval, sendCoins } from "./support/chain.ts";

const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
const rpc = `http://127.0.0.1:${rpcPort}`;
const shots = process.env["WARREN_SHOTS_DIR"] ?? "";

function env(): ChainEnv {
  const keys = process.env["WARREN_E2E_KEYS"] ?? "";
  return { rpc, chainId: "dev", keysHome: keys, gnokey: GNOKEY };
}

async function accessible(page: Page): Promise<void> {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
}

/** With WARREN_SHOTS_DIR set, a picture of `what` (the sticky top bar hidden, or it lands across a tall element). */
async function shot(page: Page, name: string, what = page.locator("#workshop")): Promise<void> {
  if (shots === "") return;
  await page.locator(".topbar").evaluate((el) => { el.style.visibility = "hidden"; });
  await what.screenshot({ path: join(shots, `${name}.png`) });
  await page.locator(".topbar").evaluate((el) => { el.style.visibility = ""; });
}

interface RoomJSON { readonly path: string; readonly slug: string; readonly title: string; readonly listed: boolean; readonly handler: boolean; readonly owner: string; readonly exits: readonly { dir: string; to: string }[] }

async function roomOn(ref: string): Promise<RoomJSON | null> {
  return JSON.parse(await qeval(rpc, `RoomJSON(${JSON.stringify(ref)})`)) as RoomJSON | null;
}

/** Connect a burner for building, funded from test1 with `ugnot`; no Join is asked for. Returns its address. */
async function burnerForBuilding(page: Page, ugnot: number): Promise<string> {
  const ws = page.locator("#workshop");
  await ws.getByRole("button", { name: "Connect a wallet" }).click();
  await expect(page.getByRole("dialog", { name: "Connect to build" })).toBeVisible();
  await page.getByRole("button", { name: "Make my key" }).click();
  const burner = page.getByRole("dialog", { name: "Play without a wallet" });
  await burner.getByRole("checkbox", { name: "I understand" }).check();
  await burner.getByRole("button", { name: "Make my key" }).click();
  const address = (await burner.getByTestId("burner-address").textContent({ timeout: 30_000 })) ?? "";
  expect(address).toMatch(/^g1[a-z0-9]{38}$/);
  await sendCoins(env(), "test1", address, ugnot);
  await expect(burner).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("dialog", { name: "Join the Warren" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/build$/);
  return address;
}

/**
 * Run one of the gnokey commands the Workshop shows, as a builder would: from
 * the folder holding the files, with test1 in place of YOUR_KEY.
 */
function runShownCommand(command: string, dir: string): Promise<string> {
  const words = command.split(" ");
  expect(words[0]).toBe("gnokey");
  expect(words.at(-1)).toBe("YOUR_KEY");
  const args = [...words.slice(1, -1), "-insecure-password-stdin", "-home", env().keysHome, "test1"];
  return new Promise((ok, no) => {
    const child = execFile(GNOKEY, args, { cwd: dir, timeout: 120_000, maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
      const out = `${stdout}${stderr}`;
      if (err || out.includes("--= Error =--")) no(new Error(`${command}\n${out.slice(0, 800)}`));
      else ok(out);
    });
    child.stdin?.end("\n");
  });
}

/** The package files of a /vm.m_addpkg, by name, in the order they were signed. */
function fileNames(m: AdenaMessage | undefined): string[] {
  return m?.type === "/vm.m_addpkg" ? m.value.package.files.map((f) => f.name) : [];
}

test("workshop: template -> check -> burner deploy -> live -> listed -> dug in from the Portal Hall", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/build");
  const ws = page.locator("#workshop");
  await expect(ws.getByRole("heading", { name: "Workshop" })).toBeVisible();

  // pick the riddle; the editor holds its code, the check finds nothing wrong
  await ws.getByRole("radio", { name: /Riddle/ }).check();
  const editor = ws.getByRole("textbox", { name: /study\.gno/ });
  await expect(editor).toHaveValue(/package study/);
  await expect(editor).toHaveValue(/templates\.Riddle\{/);
  await expect(ws.locator(".lint")).toContainText("Nothing the check knows to look for is wrong.");
  await accessible(page);
  if (shots !== "") await page.screenshot({ path: join(shots, "build-page.png") });

  // break it: the check says where, and the line button puts the caret there
  const good = await editor.inputValue();
  await editor.fill(good.replace("\tkit.Check(ctx, cur)\n", ""));
  const missing = ws.locator(".lint-item").filter({ hasText: "kit.Check" });
  await expect(missing.first()).toBeVisible();
  await expect(ws.getByRole("button", { name: "Deploy", exact: true })).toHaveCount(0);
  await shot(page, "workshop-check-error", ws.locator(".lint"));
  await editor.fill(good);
  await expect(ws.locator(".lint")).toContainText("Nothing the check knows to look for is wrong.");
  await shot(page, "workshop-top");

  // the sketch edits the Scene literal in the code
  const scene = ws.getByRole("textbox", { name: "Scene" });
  await scene.fill("bg=brick;floor=wood;prop=book@5,3;light=lantern@8,1");
  await expect(editor).toHaveValue(/Scene: "bg=brick;floor=wood;prop=book@5,3;light=lantern@8,1"/);
  await expect(ws.getByText(/A good scene: 4 of/)).toBeVisible();

  // connect a key for building: a burner, funded from test1; no Join asked for
  const address = await burnerForBuilding(page, 20_000_000);

  // the namespace is the key's own address now
  const path = `gno.land/r/${address}/study/v1`;
  await expect(ws.locator(".deploy")).toContainText(path);
  await expect(ws.locator(".deploy")).toContainText("deploys packages at once");

  // the cost is simulated and shown before anything is signed
  await ws.getByRole("button", { name: "Preview the cost" }).click();
  const facts = ws.locator(".deploy-facts").last();
  await expect(facts).toContainText("simulated", { timeout: 30_000 });
  await expect(facts).toContainText(/Storage\s*\d+ bytes: [\d.]+ GNOT deposit/);
  // the gnokey commands carry the real path and the simulated numbers
  await ws.getByText("Deploy with gnokey instead").click();
  const cmd = ws.locator(".cli .deploy-cmd code").last();
  await expect(cmd).toContainText(`-pkgpath ${path}`);
  await expect(cmd).not.toContainText("-gas-wanted 100000000 ");
  await expect(ws.locator(".cli-file")).toHaveCount(2);
  await accessible(page);
  await shot(page, "workshop-deploy");

  await ws.getByRole("button", { name: "Deploy", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Deploy this room?" });
  await expect(confirm).toContainText(path);
  await confirm.getByRole("button", { name: "Deploy" }).click();

  // live at once on gnodev; the world knows the room, unlisted (it has code)
  const watch = ws.locator(".watch");
  await expect(watch.locator(".badge")).toHaveText("Live", { timeout: 60_000 });
  await expect(watch).toContainText("The world knows it");
  await expect(watch).toContainText("unlisted for now");
  // and the path is taken now: the deploy section says so instead of offering it again
  await expect(ws.locator(".deploy")).toContainText("a path is deployed once");
  const room = await roomOn(path);
  expect(room).not.toBeNull();
  expect(room?.owner).toBe(address);
  expect(room?.handler).toBe(true);
  expect(room?.listed).toBe(false);
  expect(room?.title).toBe("The Quiet Study");
  await shot(page, "workshop-live");

  // the stewards read it and list it; the page offers the Dig
  await propose(env(), "list", room?.slug ?? "", "E2E: the Workshop's room, read and listed.");
  const dig = ws.locator("form.dig");
  await expect(dig).toBeVisible({ timeout: 45_000 });
  await dig.getByRole("textbox", { name: "Exit from the hall" }).fill("east");
  await expect(dig).toContainText("The Portal Hall already has an exit called east.");
  // the room's slug names the exit: study on a fresh chain, study-2 on one this test ran on before
  const exit = room?.slug ?? "";
  await dig.getByRole("textbox", { name: "Exit from the hall" }).fill(exit);
  await dig.getByRole("textbox", { name: "Way back (optional)" }).fill("hall");
  await expect(dig).toContainText(`Portal Hall —${exit}→ your room —hall→ back.`);
  await accessible(page);
  await shot(page, "workshop-dig");
  await dig.getByRole("button", { name: "Dig" }).click();
  const ok = page.getByRole("dialog", { name: "Dig a way in?" });
  await ok.getByRole("button", { name: "Dig" }).click();
  await expect(ws.getByText(`The Portal Hall's ${exit} exit leads here`, { exact: false })).toBeVisible({ timeout: 60_000 });
  const hall = await roomOn("portalhall");
  expect(hall?.exits.some((e) => e.dir === exit && e.to === path)).toBe(true);
  expect((await roomOn(path))?.exits.some((e) => e.dir === "hall")).toBe(true);
  await shot(page, "workshop-dug");

  // and the room page runs the same check on the deployed code
  await page.goto(`/room/${room?.slug ?? ""}`);
  await expect(page.locator(".code-check")).toContainText("Code check: nothing found", { timeout: 30_000 });
  await shot(page, "room-code-check", page.locator("#room-info"));
});

test("every template, as the Workshop writes it, deploys from the page with a burner, the default first", async ({ page }) => {
  // The chain refuses a package whose files are not sorted by name, and the
  // Workshop holds them as [gnomod.toml, <name>.gno]: "cellar" (the default)
  // and "garden" sort before "gnomod.toml", so they are the ones that test it.
  test.setTimeout(420_000);
  await page.goto("/build");
  const ws = page.locator("#workshop");
  expect(TEMPLATES[0]).toBe(FIRST_TEMPLATE);
  await expect(ws.locator(`input[type="radio"][value="${FIRST_TEMPLATE.id}"]`)).toBeChecked();
  const address = await burnerForBuilding(page, 100_000_000);
  for (const t of TEMPLATES) {
    await ws.locator(`input[type="radio"][value="${t.id}"]`).check();
    const path = `gno.land/r/${address}/${t.name}/v1`;
    await expect(ws.locator(".deploy")).toContainText(path);
    await ws.getByRole("button", { name: "Preview the cost" }).click();
    await expect(ws.locator(".deploy-facts").last()).toContainText("simulated", { timeout: 30_000 });
    await ws.getByRole("button", { name: "Deploy", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "Deploy this room?" });
    await expect(confirm).toContainText(path);
    await confirm.getByRole("button", { name: "Deploy" }).click();
    await expect(ws.locator(".watch").filter({ hasText: path }).locator(".badge"), t.id).toHaveText("Live", { timeout: 60_000 });
    const r = await roomOn(path);
    expect(r, t.id).not.toBeNull();
    expect(r?.owner, t.id).toBe(address);
    // a room with no code is listed at once; one with code waits for the stewards
    expect(r?.listed, t.id).toBe(t.id === "scenery");
    expect(r?.handler, t.id).toBe(t.id !== "scenery");
  }
});

test("the gnokey route: the files and commands the Workshop shows deploy the default template", async ({ page }) => {
  // The page's fallback for any wallet: copy the files into a folder, run the two commands from it.
  test.setTimeout(180_000);
  // a version no earlier run used (a reused dev chain keeps its packages)
  let version = 1;
  const at = (v: number): string => `gno.land/r/${TEST1_ADDR}/${FIRST_TEMPLATE.name}/v${String(v)}`;
  while ((await roomOn(at(version))) !== null) version++;
  const path = at(version);
  await page.goto("/build");
  const ws = page.locator("#workshop");
  await expect(ws.locator(`input[type="radio"][value="${FIRST_TEMPLATE.id}"]`)).toBeChecked();
  await ws.getByLabel("Namespace").fill(TEST1_ADDR);
  await ws.getByLabel("Version").fill(String(version));
  const cli = ws.locator("details.cli");
  await expect(cli).toHaveAttribute("open", "");
  await expect(cli.locator(".deploy-cmd").first()).toContainText(`-pkgpath ${path} `);

  const names = await cli.locator(".cli-file-h code").allTextContents();
  const bodies = await cli.locator(".cli-file pre code").allTextContents();
  expect([...names].sort()).toEqual([`${FIRST_TEMPLATE.name}.gno`, "gnomod.toml"]);
  expect(bodies).toHaveLength(names.length);
  const commands = await cli.locator(".deploy-cmd pre code").allTextContents();
  expect(commands).toHaveLength(2);
  const [simulate = "", send = ""] = commands;
  expect(simulate).toContain("-simulate only");
  expect(send).not.toContain("-simulate");

  const dir = await mkdtemp(join(tmpdir(), "warren-gnokey-route-"));
  try {
    for (const [i, name] of names.entries()) await writeFile(join(dir, name), bodies[i] ?? "");
    expect(await runShownCommand(simulate, dir)).toMatch(/^OK!/mu);
    expect(await roomOn(path)).toBeNull();
    expect(await runShownCommand(send, dir)).toMatch(/^OK!/mu);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const room = await roomOn(path);
  expect(room?.owner).toBe(TEST1_ADDR);
  expect(room?.handler).toBe(true);
  expect(room?.listed).toBe(false);
});

test("Adena deploys the default template: one approval, its files sorted by name, the room registered", async ({ page }) => {
  test.setTimeout(180_000);
  const adena = await installAdenaMock(page, { rpc, chainId: "dev" });
  await sendCoins(env(), "test1", adena.address, 50_000_000);
  await page.goto("/build");
  const ws = page.locator("#workshop");
  await ws.getByRole("button", { name: "Connect a wallet" }).click();
  await page.getByRole("dialog", { name: "Connect to build" }).getByRole("button", { name: "Connect Adena" }).click();
  const path = `gno.land/r/${adena.address}/${FIRST_TEMPLATE.name}/v1`;
  await expect(ws.locator(".deploy")).toContainText(path, { timeout: 30_000 });
  await expect(ws.locator(".deploy")).toContainText("Adena");
  await expect(page.getByRole("dialog", { name: "Join the Warren" })).toHaveCount(0);

  // the chain prices new code only for a signed transaction: Adena simulates it, the page shows no numbers of its own
  await ws.getByRole("button", { name: "Preview the cost" }).click();
  await expect(ws.locator(".deploy")).toContainText("Adena simulates this deploy itself");
  await ws.getByRole("button", { name: "Deploy", exact: true }).click();
  await expect(ws.locator(".watch").filter({ hasText: path }).locator(".badge")).toHaveText("Live", { timeout: 60_000 });

  expect(adena.contracts).toHaveLength(1);
  const c = adena.contracts.at(0);
  expect(c?.answer).toBe("TRANSACTION_SUCCESS");
  expect(c?.messages.map((m) => m.type)).toEqual(["/vm.m_addpkg"]);
  // Adena signs the files in the order it is given them; the chain wants them sorted
  expect(fileNames(c?.messages.at(0))).toEqual([`${FIRST_TEMPLATE.name}.gno`, "gnomod.toml"]);
  expect(c?.signed?.simulated).toBe(true);
  expect(c?.gasWanted ?? null).toBeNull();
  expect(c?.hash).toMatch(/^[0-9a-f]{64}$/u);
  const room = await roomOn(path);
  expect(room?.owner).toBe(adena.address);
  expect(room?.handler).toBe(true);
  expect(room?.listed).toBe(false);
});
