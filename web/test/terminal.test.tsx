// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LineView, plainText } from "../src/terminal/Line.tsx";
import { MAX_LINES, useTerminal } from "../src/terminal/store.ts";
import { CHARS_PER_SEC, MAX_BLOCK_MS, blockDone, rateFor, revealed } from "../src/terminal/typewriter.ts";
import { logLine, lookLines } from "../src/command/look.ts";
import type { Line } from "../src/terminal/types.ts";
import { room } from "./helpers.ts";

afterEach(() => { cleanup(); });

const HOSTILE = `<img src=x onerror=alert(1)> == The Threshold == [Play](javascript:alert(1))`;

describe("LineView renders hostile text as text", () => {
  it("never creates markup from world text", () => {
    const line: Line = { id: 1, lane: "world", kind: "prose", text: HOSTILE };
    const { container } = render(<ul><LineView line={line} onAct={() => undefined} reveal={null} /></ul>);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
  });

  it("makes a speaker's name a button with an AI badge, and the speech plain text", () => {
    const onAct = vi.fn();
    const line = { id: 2, ...logLine({ h: 1, name: "bob", kind: "say", text: HOSTILE, agent: true, by: "" }, false) };
    render(<ul><LineView line={line} onAct={onAct} reveal={null} /></ul>);
    fireEvent.click(screen.getByRole("button", { name: "bob" }));
    expect(onAct).toHaveBeenCalledWith({ player: "bob" });
    expect(screen.getByText("AI")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(plainText(line)).toBe(`bob [AI] says: ${HOSTILE}`);
  });

  it("draws a room's narration with its own mark, under no name and with nothing to click", () => {
    const onAct = vi.fn();
    const line = { id: 9, ...logLine({ h: 1, name: "", kind: "echo", text: `bob says: ${HOSTILE}`, agent: false, by: "bob" }, true) };
    const { container } = render(<ul><LineView line={line} onAct={onAct} reveal={null} /></ul>);
    expect(container.querySelector("li")?.className).toContain("ln-narration");
    expect(container.querySelector(".narr-mark")?.textContent).toBe("»");
    expect(container.querySelector(".narr")?.textContent).toBe(`bob says: ${HOSTILE}`);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(container.querySelector(".who, .speech, img, a")).toBeNull();
    expect(container.querySelector(".sr-only")?.textContent).toBe("The room: ");
    // typing out keeps the mark and reveals the words
    const typing = render(<ul><LineView line={line} onAct={onAct} reveal={3} /></ul>);
    expect(typing.container.querySelector(".narr")?.textContent).toBe("bob");
  });

  it("labels a ghost trial's lines, the echo with its count", () => {
    const world: Line = { id: 20, lane: "world", kind: "prose", text: "The Warden looks up.", trial: true };
    const echo: Line = { id: 21, lane: "client", kind: "echo", text: "talk to warden", trial: true, receipt: "trial · simulated · not saved · 1 of 20" };
    const saved: Line = { id: 22, lane: "world", kind: "prose", text: "The Warden looks up." };
    const { container } = render(<ul>{[world, echo, saved].map((l) => <LineView key={l.id} line={l} onAct={() => undefined} reveal={null} />)}</ul>);
    const [w, e, s] = [...container.querySelectorAll("li")];
    expect(w.className).toContain("ln-trial");
    expect(w.querySelector(".trial-tag")?.textContent).toBe("trial · not saved");
    expect(e.className).toContain("ln-trial");
    expect(e.querySelector(".receipt")?.textContent).toBe("trial · simulated · not saved · 1 of 20");
    expect(s.className).not.toContain("ln-trial");
    expect(s.querySelector(".trial-tag")).toBeNull();
  });

  it("turns only RoomJSON-built tokens into controls", () => {
    const onAct = vi.fn();
    const lines = lookLines(room("commons"), null).map((l, i) => ({ ...l, id: i }));
    render(<ul>{lines.map((l) => <LineView key={l.id} line={l} onAct={onAct} reveal={null} />)}</ul>);
    fireEvent.click(screen.getByRole("button", { name: "west" }));
    expect(onAct).toHaveBeenCalledWith({ go: "west" });
    fireEvent.click(screen.getByRole("button", { name: "silver feather" }));
    expect(onAct).toHaveBeenLastCalledWith({ examine: "silver feather" });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["south", "east", "west", "silver feather", "cyrus", "ada", "dot"]);
  });

  it("types out a line while screen readers get it whole", () => {
    const line: Line = { id: 3, lane: "world", kind: "prose", text: "A long hall." };
    const { container } = render(<ul><LineView line={line} onAct={() => undefined} reveal={4} /></ul>);
    expect(container.querySelector(".body")?.textContent).toBe("A lo");
    expect(container.querySelector(".sr-only:not(.body)")?.textContent).toBeTruthy();
    expect(container.textContent).toContain("A long hall.");
  });

  it("shows a pending echo, then its receipt", () => {
    const line: Line = { id: 4, lane: "client", kind: "echo", text: "look", pending: true };
    const { container, rerender } = render(<ul><LineView line={line} onAct={() => undefined} reveal={null} /></ul>);
    expect(container.querySelector(".dots")).not.toBeNull();
    rerender(<ul><LineView line={{ ...line, pending: false, receipt: "0.3 s · 0.012 GNOT" }} onAct={() => undefined} reveal={null} /></ul>);
    expect(container.querySelector(".receipt")?.textContent).toBe("0.3 s · 0.012 GNOT");
  });
});

describe("terminal store", () => {
  it("keeps a ring of lines and settles fresh ones", () => {
    const t = useTerminal.getState();
    t.clear();
    const ids = t.append([{ lane: "world", kind: "prose", text: "a", fresh: true }, { lane: "world", kind: "prose", text: "b" }]);
    expect(ids).toHaveLength(2);
    useTerminal.getState().settle();
    expect(useTerminal.getState().lines.every((l) => !l.fresh)).toBe(true);
    useTerminal.getState().append(Array.from({ length: MAX_LINES + 20 }, (_, i) => ({ lane: "world" as const, kind: "prose" as const, text: String(i) })));
    expect(useTerminal.getState().lines).toHaveLength(MAX_LINES);
    const id = useTerminal.getState().append([{ lane: "client", kind: "echo", text: "look", pending: true }]).at(0);
    useTerminal.getState().update(id ?? -1, { pending: false, receipt: "ok" });
    expect(useTerminal.getState().lines.at(-1)).toMatchObject({ pending: false, receipt: "ok" });
  });

  it("remembers commands without repeating the last one", () => {
    const t = useTerminal.getState();
    t.remember("look");
    t.remember("look");
    t.remember("n");
    expect(useTerminal.getState().history.slice(-2)).toEqual(["look", "n"]);
    expect(JSON.parse(window.sessionStorage.getItem("warren.history") ?? "[]")).toContain("n");
  });
});

describe("typewriter (900 chars/s, at most 600 ms a block)", () => {
  it("reveals lines one after another", () => {
    expect(rateFor(100)).toBe(CHARS_PER_SEC / 1000);
    expect(rateFor(1200)).toBe(1200 / MAX_BLOCK_MS);
    expect(revealed([5, 5], 0)).toEqual([0, 0]);
    expect(revealed([5, 5], 7 / 0.9)).toEqual([5, 2]);
    expect(blockDone([5, 5], 11)).toBe(false);
    expect(blockDone([5, 5], 12)).toBe(true);
    expect(blockDone([3000], MAX_BLOCK_MS)).toBe(true);
  });
});
