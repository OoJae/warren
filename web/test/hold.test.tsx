// @vitest-environment jsdom
// The log holds still while a pointer is down on it: pressing an exit while a
// room's look types out finishes the typing, and following the grown text
// would slide the exit from under the pointer, so the click would be lost.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Terminal } from "../src/terminal/Terminal.tsx";
import { useTerminal } from "../src/terminal/store.ts";

vi.mock("../src/terminal/controller.tsx", () => ({
  useCommands: () => ({ run: () => undefined, act: () => undefined, tip: () => undefined, tipping: false, self: null, room: null }),
}));

afterEach(() => { cleanup(); useTerminal.getState().clear(); });

/** jsdom has no layout: give the scroller a height, a content height and a scroll position. */
function fakeLayout(el: HTMLElement): { content: (h: number) => void; top: () => number } {
  let scrollHeight = 0;
  let scrollTop = 0;
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 100 });
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => scrollHeight });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (v: number) => { scrollTop = Math.max(0, Math.min(v, scrollHeight - 100)); },
  });
  return { content: (h) => { scrollHeight = h; }, top: () => scrollTop };
}

const say = (text: string) => ({ lane: "world" as const, kind: "prose" as const, text });

describe("the log under a pressed pointer", () => {
  it("does not follow new text until the pointer is released", async () => {
    const qc = new QueryClient();
    const { container } = render(<QueryClientProvider client={qc}><Terminal /></QueryClientProvider>);
    const el = container.querySelector<HTMLElement>(".term-scroll");
    if (!el) throw new Error("no scroller");
    const box = fakeLayout(el);

    box.content(500);
    act(() => { useTerminal.getState().append([{ lane: "client", kind: "echo", text: "look" }]); });
    expect(box.top()).toBe(400); // at the bottom, following

    fireEvent.pointerDown(el);
    box.content(800);
    act(() => { useTerminal.getState().append([say("The rest of the look types out.")]); });
    expect(box.top()).toBe(400); // held: what was under the pointer stays there

    fireEvent.pointerUp(window);
    await act(() => new Promise((r) => { requestAnimationFrame(() => { r(undefined); }); }));
    expect(box.top()).toBe(700); // released: back at the bottom
  });
});
