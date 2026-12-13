import { describe, expect, it, vi } from "vitest";
import { ReadError, createRpc } from "../src/chain/rpc.ts";
import { qeval, stringResult } from "../src/chain/qeval.ts";
import { BadRefError, createReads } from "../src/world/reads.ts";
import { DecodeError } from "../src/world/decode.ts";
import { WORLD, errorBody, fakeFetch, fixture, json, qevalBody } from "./helpers.ts";

const noSleep = (): Promise<void> => Promise.resolve();

describe("rpc", () => {
  it("returns Data and Height of an abci_query", async () => {
    const rpc = createRpc("http://node", { fetch: () => Promise.resolve(json(qevalBody("hi", 7))) });
    const r = await qeval(rpc, WORLD, "WorldJSON()");
    expect(r).toEqual({ value: "hi", height: 7 });
  });

  it("retries transport failures with backoff, then succeeds", async () => {
    let n = 0;
    const sleep = vi.fn<(ms: number) => Promise<void>>(noSleep);
    const rpc = createRpc("http://node", {
      sleep,
      fetch: () => (++n < 3 ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(json(qevalBody("ok")))),
    });
    expect((await qeval(rpc, WORLD, "X()")).value).toBe("ok");
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([400, 1200]);
  });

  it("gives up after the last backoff with a transport ReadError", async () => {
    const rpc = createRpc("http://node", { sleep: noSleep, fetch: () => Promise.resolve(new Response("", { status: 502 })) });
    const e = await qeval(rpc, WORLD, "X()").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ReadError);
    expect((e as ReadError).transport).toBe(true);
  });

  it("does not retry chain errors, and knows a missing world", async () => {
    const f = vi.fn(() => Promise.resolve(json(errorBody("/vm.InvalidPkgPathError", "package not found: gno.land/r/x"))));
    const rpc = createRpc("http://node", { sleep: noSleep, fetch: f });
    const e = await qeval(rpc, WORLD, "WorldJSON()").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ReadError);
    expect((e as ReadError).notDeployed).toBe(true);
    expect((e as ReadError).transport).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed RPC body", async () => {
    const rpc = createRpc("http://node", { fetch: () => Promise.resolve(json({ jsonrpc: "2.0", error: { code: -32603 } })) });
    await expect(qeval(rpc, WORLD, "X()")).rejects.toThrow(/bad RPC response/);
  });

  it("stringResult: null V is an empty string; non-strings are errors", () => {
    const enc = (o: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(o));
    expect(stringResult(enc({ results: [{ T: {}, V: null }] }))).toBe("");
    expect(() => stringResult(enc({ results: [{ V: { value: 3 } }] }))).toThrow(ReadError);
    expect(() => stringResult(enc({ results: [] }))).toThrow(ReadError);
    expect(() => stringResult(new TextEncoder().encode("{nope"))).toThrow(ReadError);
  });
});

describe("reads", () => {
  const answers = {
    "WorldJSON()": fixture("world.json"),
    'RoomJSON("commons")': fixture("room-commons.json"),
    'RoomJSON("nowhere")': "null",
    "RoomsJSON(1)": fixture("rooms-1.json"),
    'PlayerJSON("ada")': fixture("player-ada.json"),
    "JournalJSON()": fixture("journal.json"),
    "MapSVG()": fixture("map.svg"),
    'FlagsJSON("commons")': fixture("flags-commons.json"),
  };

  it("decodes every read from captured chain answers", async () => {
    const { fetch } = fakeFetch(answers);
    const reads = createReads(createRpc("http://node", { fetch }), WORLD);
    const world = await reads.world();
    expect(world.spawn).toBe(WORLD);
    expect(world.rooms).toBe(9);
    const commons = await reads.room("commons");
    expect(commons?.title).toBe("The Commons");
    expect(commons?.exits.map((e) => e.dir)).toEqual(["south", "east", "west"]);
    expect(await reads.room("nowhere")).toBeNull();
    expect((await reads.rooms(1)).length).toBe(9);
    const ada = await reads.player("ada");
    expect(ada?.inventory[0]?.name).toBe("silver feather");
    expect((await reads.journal()).length).toBeGreaterThan(0);
    expect(await reads.mapSvg()).toMatch(/^<svg/);
    expect(await reads.flags("commons")).toEqual([]);
  });

  it("never builds an expression from an unvalidated value", async () => {
    const { fetch, asked } = fakeFetch(answers);
    const reads = createReads(createRpc("http://node", { fetch }), WORLD);
    for (const bad of ['commons")+X("', "../etc", "Commons", "", "a".repeat(30), "commons\n"]) {
      await expect(reads.room(bad)).rejects.toBeInstanceOf(BadRefError);
      await expect(reads.sceneSvg(bad)).rejects.toBeInstanceOf(BadRefError);
    }
    await expect(reads.player('ada"); panic("')).rejects.toBeInstanceOf(BadRefError);
    await expect(reads.rooms(0)).rejects.toBeInstanceOf(BadRefError);
    await expect(reads.rooms(1.5)).rejects.toBeInstanceOf(BadRefError);
    expect(asked).toEqual([]);
  });

  it("accepts a room path as well as a slug", async () => {
    const { fetch, asked } = fakeFetch({ 'RoomJSON("gno.land/r/nym-warren001/rooms/commons/v1")': fixture("room-commons.json") });
    const reads = createReads(createRpc("http://node", { fetch }), WORLD);
    expect((await reads.room("gno.land/r/nym-warren001/rooms/commons/v1"))?.slug).toBe("commons");
    expect(asked).toEqual([`${WORLD}.RoomJSON("gno.land/r/nym-warren001/rooms/commons/v1")`]);
  });

  it("turns malformed JSON into a DecodeError", async () => {
    const { fetch } = fakeFetch({ "WorldJSON()": '{"version":"v1"}', 'RoomJSON("commons")': "{not json" });
    const reads = createReads(createRpc("http://node", { fetch }), WORLD);
    await expect(reads.world()).rejects.toBeInstanceOf(DecodeError);
    await expect(reads.room("commons")).rejects.toBeInstanceOf(DecodeError);
  });
});
