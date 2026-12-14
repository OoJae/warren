import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { orReload, retrying } from "../src/ui/chunks.ts";

describe("retrying a chunk", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("loads on a later try, after waiting", async () => {
    const load = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"))
      .mockResolvedValue("chunk");
    const p = retrying(load, [100, 300]);
    await vi.advanceTimersByTimeAsync(99);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300);
    await expect(p).resolves.toBe("chunk");
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("does not wait when the first try loads", async () => {
    const load = vi.fn(() => Promise.resolve(1));
    await expect(retrying(load, [100])).resolves.toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("gives up after one try past the last wait, with the last failure", async () => {
    let n = 0;
    const load = vi.fn(() => Promise.reject(new Error(`try ${String(++n)}`)));
    const p = retrying(load, [100, 300]);
    const settled = expect(p).rejects.toThrow("try 3");
    await vi.advanceTimersByTimeAsync(400);
    await settled;
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe("reloading for a page's chunk", () => {
  let store: Map<string, string>;
  const reload = vi.fn();

  beforeEach(() => {
    store = new Map();
    reload.mockReset();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
    vi.stubGlobal("location", { reload });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("reloads once, and leaves the import pending while the page goes", async () => {
    const p = orReload(new Error("gone"));
    expect(reload).toHaveBeenCalledTimes(1);
    const raced = await Promise.race([p.then(() => "settled", () => "settled"), Promise.resolve("pending")]);
    expect(raced).toBe("pending");
  });

  it("within a minute of a reload, lets the failure stand", async () => {
    store.set("warren.chunk-reload", String(Date.now() - 30_000));
    await expect(orReload(new Error("gone"))).rejects.toThrow("gone");
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads again once the minute has passed", () => {
    store.set("warren.chunk-reload", String(Date.now() - 61_000));
    void orReload(new Error("gone"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("without storage, never reloads (it could not tell a loop)", async () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => { throw new DOMException("denied", "SecurityError"); },
      setItem: () => { throw new DOMException("denied", "SecurityError"); },
    });
    await expect(orReload("not an error")).rejects.toThrow("not an error");
    expect(reload).not.toHaveBeenCalled();
  });
});
