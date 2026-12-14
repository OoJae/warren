import { describe, expect, it } from "vitest";
import { LOCAL, MAINNET, ONYX } from "../src/config/networks.ts";
import { codeCommit, joinTerms, parseTwinUrl, twinHref } from "../src/config/site.ts";
import { classifyLine } from "../src/command/classify.ts";
import { costText, shortText } from "../src/shell/JoinDialog.tsx";
import { DecodeError, decodePlayer } from "../src/world/decode.ts";
import { fixtureJSON, room, roomWith } from "./helpers.ts";

const TWIN = "https://twin.example/";
const text = (t: readonly { text: string }[]): string => t.map((x) => x.text).join("");

describe("the testnet twin (VITE_WARREN_TWIN_URL)", () => {
  it("takes only an absolute http(s) address", () => {
    expect(parseTwinUrl(undefined)).toBeNull();
    expect(parseTwinUrl("")).toBeNull();
    expect(parseTwinUrl("https://twin.example")).toBe(TWIN);
    expect(parseTwinUrl(" https://twin.example/onyx?x=1#y ")).toBe("https://twin.example/onyx/");
    expect(parseTwinUrl("javascript:alert(1)")).toBeNull();
    expect(parseTwinUrl("https://me:pw@twin.example/")).toBeNull();
    expect(parseTwinUrl("twin.example")).toBeNull();
  });

  it("is offered only where play needs a wallet and real GNOT", () => {
    expect(twinHref("/room/commons", MAINNET, TWIN)).toBe("https://twin.example/room/commons");
    expect(twinHref("/", MAINNET, TWIN)).toBe(TWIN);
    expect(twinHref("/room/commons", MAINNET, "https://twin.example/onyx/")).toBe("https://twin.example/onyx/room/commons");
    expect(twinHref("/map", MAINNET, TWIN)).toBe("https://twin.example/map");
    // a player there is not this network's, and the same name may be someone else's: the front door
    expect(twinHref("/player/ada", MAINNET, TWIN)).toBe(TWIN);
    // a route it does not recognise goes to the twin's front door
    expect(twinHref("//evil.example/x", MAINNET, TWIN)).toBe(TWIN);
    expect(twinHref("///evil", MAINNET, TWIN)).toBe(TWIN);
    expect(twinHref("/room/commons", MAINNET, null)).toBeNull();
    expect(twinHref("/room/commons", ONYX, TWIN)).toBeNull();
    expect(twinHref("/room/commons", LOCAL, TWIN)).toBeNull();
  });

  it("makes the ghost's join hint true on each network", () => {
    expect(text(joinTerms(ONYX, TWIN))).toBe(" to join (testnet, free).");
    expect(text(joinTerms(LOCAL, TWIN))).toBe(" to join (local chain, free).");
    expect(text(joinTerms(MAINNET, null))).toBe(" to join (with Adena and GNOT on gno.land mainnet).");
    const t = joinTerms(MAINNET, TWIN);
    expect(text(t)).toBe(" to join (with Adena and GNOT on gno.land mainnet), or play free on the testnet.");
    expect(t.find((x) => x.act !== undefined)?.act).toEqual({ href: TWIN });
  });

  it("names the code Onyx runs, and nothing elsewhere", () => {
    expect(codeCommit(ONYX)).toBe("3b45dfc");
    expect(codeCommit(MAINNET)).toBeNull();
    expect(codeCommit(LOCAL)).toBeNull();
  });
});

describe("dialogue options (templates.Dialogue)", () => {
  const commons = room("commons");
  const c = { room: commons, next: null, self: "ada" };

  it("makes an option's key a button that sends choose <key>", () => {
    const l = classifyLine("[2] Tell me about the Star Chart.", c);
    expect(l).toMatchObject({ lane: "world", kind: "prose", text: "[2] Tell me about the Star Chart." });
    expect(l.tokens).toEqual([{ text: "[2]", act: { run: "choose 2" } }, { text: " Tell me about the Star Chart." }]);
    expect(classifyLine("[go-back_2] Back.", c).tokens?.[0]).toEqual({ text: "[go-back_2]", act: { run: "choose go-back_2" } });
  });

  it("only in a room that answers choose, and only for a key the template allows", () => {
    expect(classifyLine("[2] Tell me about the Star Chart.", { ...c, room: roomWith({ verbs: ["talk"] }) }).tokens).toBeUndefined();
    expect(classifyLine("[2] Tell me.", { ...c, room: null }).tokens).toBeUndefined();
    for (const raw of ["[A] Upper case.", "[2;drop feather] x", "[2 3] x", "[] x", "[2]x", "[abcdefghijklmnopq] seventeen", "[_2] x", "x [2] y"]) {
      expect(classifyLine(raw, c).tokens, raw).toBeUndefined();
    }
  });
});

describe("PlayerJSON progress (from the freeze pass)", () => {
  const ada = fixtureJSON("player-ada.json") as Record<string, unknown>;

  it("is null for a world that sends none, as Onyx's does", () => {
    expect("progress" in ada).toBe(false);
    expect(decodePlayer(ada).progress).toBeNull();
  });

  it("is decoded when present, and checked", () => {
    const entry = { room: "gno.land/r/nym-warren001/rooms/library/v1", visits: 2, solved: true, flags: ["riddle-book=1"] };
    expect(decodePlayer({ ...ada, progress: [entry] }).progress).toEqual([entry]);
    expect(decodePlayer({ ...ada, progress: [] }).progress).toEqual([]);
    expect(() => decodePlayer({ ...ada, progress: [{ ...entry, visits: "2" }] })).toThrow(DecodeError);
    expect(() => decodePlayer({ ...ada, progress: [{ ...entry, flags: undefined }] })).toThrow(/progress\[0\]\.flags/);
  });
});

describe("the Join dialog's cost", () => {
  it("is one statement, with a whole quest as measured on Onyx", () => {
    const t = costText({ feeUgnot: 12_800n, depositUgnot: 247_500n, bytes: 2475, estimate: false });
    expect(t).toMatch(/^Joining costs 0\.0128 GNOT in gas and locks 0\.2475 GNOT of deposit for the 2\.\d KB it stores, most of it returned if you leave;/);
    expect(t).toContain("on the Onyx testnet the whole Star Chart quest, Join included, took 0.26 GNOT in fees and locked 1.15 GNOT of deposit.");
    expect(t.split(". ").length).toBe(1);
    expect(t).not.toContain("Capped");
    const est = costText({ feeUgnot: 16_000n, depositUgnot: 247_100n, bytes: 2471, estimate: true });
    expect(est).toContain("costs about 0.016 GNOT in gas and locks about 0.2471 GNOT of deposit");
    expect(est).toMatch(/\(An estimate: this account has not signed anything yet\.\)$/);
  });
});

describe("the Join dialog for an account short of GNOT", () => {
  it("needs Join's deposit and the gas its simulation holds back, at the chain's price", async () => {
    const { joinNeeds } = await import("../src/play/engine.ts");
    // 0.2471 of deposit, 0.01 for a long name and a session grant, 0.08 for an 80M-gas probe at 1 ugnot per 1,000 gas
    expect(joinNeeds({ gas: 1000n, amount: 1n })).toEqual({ needsUgnot: 340_000n, probeUgnot: 80_000n });
    expect(joinNeeds({ gas: 1000n, amount: 2n })).toEqual({ needsUgnot: 420_000n, probeUgnot: 160_000n });
  });

  it("says what the account holds and what a Join needs, instead of the cost", () => {
    const est = { feeUgnot: 16_000n, depositUgnot: 247_100n, bytes: 2471, estimate: true };
    expect(shortText(est)).toBeNull();
    expect(shortText({ ...est, short: { holdsUgnot: 300_000n, needsUgnot: 340_000n, probeUgnot: 80_000n } })).toBe(
      "This account holds 0.3 GNOT, and joining needs about 0.34 GNOT on it: about 0.2471 GNOT of deposit for what a Join stores, most of it returned if you leave, and up to 0.08 GNOT of gas while the Join is checked (it burns about 0.016).",
    );
  });
});
