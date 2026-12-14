// @vitest-environment jsdom
// A sandbox build's pages (docs/design-web.md §3.3): the boot notice, the
// banner, the faucet button, the throwaway key as the only way in, no gnoweb
// link anywhere, the Workshop's own-address path, and the burner hint, which
// starts afresh with each chain id. `network` is the sandbox here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { bootSandbox } from "../src/sandbox/boot.ts";
import { type SandboxHealth, parseHealth } from "../src/sandbox/health.ts";
import { useSandbox } from "../src/sandbox/store.ts";
import type { FaucetAnswer } from "../src/sandbox/faucet.ts";
import { SandboxBanner } from "../src/shell/SandboxBanner.tsx";
import { SandboxFaucet } from "../src/shell/SandboxFaucet.tsx";
import { PlayDialog } from "../src/shell/PlayDialog.tsx";
import { RoomPanel } from "../src/panels/RoomPanel.tsx";
import { BuildPage } from "../src/shell/BuildPage.tsx";
import { NotOpen } from "../src/shell/Home.tsx";
import { usePlay } from "../src/session/store.ts";
import { json, roomWith } from "./helpers.ts";

const RPC = "http://sandbox.test:8080";
const ADDR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const chain = vi.hoisted(() => ({ id: "warren-sandbox-261214-1300" }));

vi.mock("../src/config/networks.ts", async (load) => {
  const real = await load<typeof import("../src/config/networks.ts")>();
  // the chain id as /health named it when "the page" booted (a getter: the burner hint test boots twice)
  const network = { ...real.SANDBOX, rpcUrl: "http://sandbox.test:8080" };
  Object.defineProperty(network, "chainId", { get: () => chain.id, enumerable: true });
  return { ...real, network };
});
vi.mock("../src/terminal/controller.tsx", () => ({
  useCommands: () => ({ run: () => undefined, act: () => undefined, tip: () => undefined, tipping: false, self: null, room: null }),
}));

const HEALTH = {
  chainId: "warren-sandbox-261214-1300", phase: "up", height: 120,
  nextReset: "2026-12-15T04:00:00.000Z", lastReset: "2026-12-14T13:00:41.000Z",
  rooms: 7, listed: 7, faucet: { dripUgnot: "5000000", sent: 0, leftUgnot: "2000000000" },
};
const health = (patch: Record<string, unknown> = {}): SandboxHealth => parseHealth({ ...HEALTH, ...patch });

function withQueries(node: ReactNode): ReactNode {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{node}</QueryClientProvider>;
}

/** Every link on the page that leads to a gnoweb page: none, on the sandbox. */
function gnowebLinks(container: HTMLElement): string[] {
  return [...container.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "").filter((h) => h.includes("$source") || h.includes(":ghost/") || h.includes("/u/g1") || h.includes("world/v1") || h.includes("8888"));
}

beforeEach(() => {
  // no chain here: every read fails quietly
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
  // jsdom has no layout: the Workshop's scene sketch measures nothing
  vi.stubGlobal("ResizeObserver", class { observe(): void { /* no layout */ } unobserve(): void { /* no layout */ } disconnect(): void { /* no layout */ } });
  useSandbox.setState({ boot: health(), latest: health(), unreachable: false, rpc503: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  usePlay.getState().leave();
});

describe("the boot notice", () => {
  it("shows a plain page while the sandbox cannot be reached, and Try again tries again", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const answers: (Response | Error)[] = [json({ chainId: "dev" }), json(HEALTH)];
    const f = (): Promise<Response> => {
      const a = answers.shift();
      return a instanceof Error || a === undefined ? Promise.reject(a ?? new Error("none")) : Promise.resolve(a);
    };
    // the first answer is not a sandbox's: the notice waits for a click
    const booted = bootSandbox({ rpcUrl: RPC, root, fetch: f, wait: () => new Promise(() => undefined) });
    await vi.waitFor(() => { expect(root.querySelector("h1")?.textContent).toBe("The sandbox cannot be reached"); });
    expect(root.querySelector("[role=alert]")).not.toBeNull();
    const button = root.querySelector("button");
    expect(button?.textContent).toBe("Try again");
    button?.click();
    expect((await booted).chainId).toBe("warren-sandbox-261214-1300");
    // the app takes over an empty root
    expect(root.childElementCount).toBe(0);
    root.remove();
  });

  it("says the sandbox is being reset, and tries again by itself", async () => {
    const root = document.createElement("div");
    const answers = [json({ ...HEALTH, phase: "resetting" }), json(HEALTH)];
    let release: () => void = () => undefined;
    const waited = new Promise<void>((r) => { release = r; });
    const booted = bootSandbox({ rpcUrl: RPC, root, fetch: () => Promise.resolve(answers.shift() ?? json({}, 500)), wait: () => waited });
    await vi.waitFor(() => { expect(root.querySelector("h1")?.textContent).toBe("The sandbox is being reset"); });
    release();
    expect((await booted).phase).toBe("up");
  });
});

describe("the sandbox banner", () => {
  it("says when the next wipe is", () => {
    render(<SandboxBanner />);
    const s = screen.getByRole("status");
    expect(s.textContent).toMatch(/wiped every night with everything on it: next wipe 04:00 UTC/u);
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  });

  it("says it is being reset after a 503", () => {
    render(<SandboxBanner />);
    act(() => { useSandbox.setState({ rpc503: true }); });
    expect(screen.getByRole("status").textContent).toMatch(/being reset/u);
    expect(screen.getByRole("status").className).toContain("sandbox-resetting");
  });

  it("offers a reload once the sandbox runs a new chain", () => {
    render(<SandboxBanner />);
    act(() => { useSandbox.setState({ latest: health({ chainId: "warren-sandbox-261215-0400", lastReset: "2026-12-15T04:00:40.000Z" }) }); });
    expect(screen.getByRole("status").textContent).toContain("The sandbox was reset. Reload to play on the new chain.");
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });
});

describe("the faucet button", () => {
  const answer = (a: Partial<FaucetAnswer>): (() => Promise<FaucetAnswer>) => () => Promise.resolve({ ok: false, status: 0, message: "", hash: null, retryAfterSec: null, ...a });

  it("asks for the drip /health names, and shows the faucet's answer", async () => {
    const asked: string[] = [];
    render(<SandboxFaucet address={ADDR} ask={(a) => { asked.push(a); return answer({ ok: true, status: 200, message: "Sent 5000000 ugnot." })(); }} />);
    fireEvent.click(screen.getByRole("button", { name: "Get 5 sandbox GNOT" }));
    await vi.waitFor(() => { expect(screen.getByTestId("faucet-answer").textContent).toBe("Sent 5000000 ugnot."); });
    expect(asked).toEqual([ADDR]);
    expect(screen.getByRole("button", { name: "Sent" })).toHaveProperty("disabled", true);
  });

  it("shows a 429's words and waits out its Retry-After", async () => {
    render(<SandboxFaucet address={ADDR} ask={answer({ status: 429, message: "One drip per 60 seconds; try again in 42 s.", retryAfterSec: 42 })} />);
    fireEvent.click(screen.getByRole("button", { name: "Get 5 sandbox GNOT" }));
    await vi.waitFor(() => { expect(screen.getByTestId("faucet-answer").textContent).toBe("One drip per 60 seconds; try again in 42 s."); });
    const b = screen.getByRole("button", { name: "Try again in 42 s" });
    expect(b).toHaveProperty("disabled", true);
    expect(screen.getByTestId("faucet-answer").className).toContain("field-bad");
  });

  it("shows a 403's words, and may be asked again", async () => {
    render(<SandboxFaucet address={ADDR} ask={answer({ status: 403, message: "The faucet answers this sandbox's own page and programs, not a page on another site." })} />);
    fireEvent.click(screen.getByRole("button", { name: "Get 5 sandbox GNOT" }));
    await vi.waitFor(() => { expect(screen.getByTestId("faucet-answer").textContent).toContain("not a page on another site"); });
    expect(screen.getByRole("button", { name: "Get 5 sandbox GNOT" })).toHaveProperty("disabled", false);
  });
});

describe("wallets on the sandbox", () => {
  it("offers the throwaway key only, and says why", () => {
    render(<PlayDialog />);
    act(() => { usePlay.getState().openDialog(); });
    expect(screen.getByRole("heading", { name: "Play without a wallet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make my key" })).toBeTruthy();
    expect(screen.queryByText(/Connect Adena/u)).toBeNull();
    expect(screen.queryByText(/Install Adena/u)).toBeNull();
    expect(screen.getByText(/its chain id changes at every nightly wipe/u)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/testnet/iu);
  });
});

describe("no gnoweb on the sandbox", () => {
  it("leaves the room's code and gnoweb links out of its panel", () => {
    const room = roomWith({ handler: true, listed: true });
    const { container } = render(withQueries(<RoomPanel room={room} visible isSpawn={false} />));
    expect(gnowebLinks(container)).toEqual([]);
    expect(screen.queryByText(/Read its code/u)).toBeNull();
    expect(screen.queryByText(/gnoweb page/u)).toBeNull();
    // listed by the lint, not reviewed
    expect(screen.getByText("Has code · listed by lint")).toBeTruthy();
  });

  it("leaves gnoweb out of the not-open page", () => {
    const { container } = render(<NotOpen />);
    expect(gnowebLinks(container)).toEqual([]);
    expect(screen.queryByText(/gnoweb/u)).toBeNull();
  });

  it("leaves gnoweb out of the build page, and says the lister lists by lint", () => {
    const { container } = render(withQueries(<BuildPage />));
    expect(gnowebLinks(container)).toEqual([]);
    expect(container.textContent).toContain("runs no gnoweb");
    expect(container.textContent).toContain("its lister lists a room within seconds if the Workshop's code check finds no errors in its deployed code. Nobody reads it.");
    expect(container.querySelector("a[href*='gpas']")).toBeNull();
  });
});

describe("the Workshop on the sandbox", () => {
  it("puts the room under the signer's own address, with no namespace to type", () => {
    const { container } = render(withQueries(<BuildPage />));
    const ns = screen.getByLabelText("Namespace");
    expect(ns).toHaveProperty("readOnly", true);
    expect(container.textContent).toContain("On the sandbox a room goes under its signer's own address, yours once you connect a key: the sandbox refuses any other namespace.");
  });
});

describe("the burner hint", () => {
  it("starts afresh with each chain id", async () => {
    vi.resetModules();
    chain.id = "warren-sandbox-261214-1300";
    const before = await import("../src/session/burnerHint.ts");
    expect(before.useBurnerHint.getState().hint).toBeNull();
    before.markBurner("pip");
    expect(localStorage.getItem("warren.burner.warren-sandbox-261214-1300")).toBe("pip");

    // the nightly wipe: the page reloads on a new chain id
    vi.resetModules();
    chain.id = "warren-sandbox-261215-0400";
    const after = await import("../src/session/burnerHint.ts");
    expect(after.useBurnerHint.getState().hint).toBeNull();

    // and a reload on the old chain id would still find it
    vi.resetModules();
    chain.id = "warren-sandbox-261214-1300";
    expect((await import("../src/session/burnerHint.ts")).useBurnerHint.getState().hint).toBe("pip");
    localStorage.clear();
  });
});
