import { describe, expect, it } from "vitest";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { phraseRun, secretProblem } from "../src/terminal/secrets.ts";
import { isExitName } from "../src/world/validate.ts";

describe("a wallet secret never leaves the prompt (WS-8)", () => {
  it("stops a recovery phrase, however it is typed", () => {
    const words = generateMnemonic(wordlist, 256);
    expect(secretProblem(words)).toMatch(/recovery phrase/);
    expect(secretProblem(`say ${words}`)).toMatch(/recovery phrase/);
    expect(secretProblem(`'${words.toUpperCase().split(" ").join(", ")}`)).toMatch(/recovery phrase/);
    expect(secretProblem(generateMnemonic(wordlist, 128))).toMatch(/recovery phrase/);
  });

  it("stops a raw private key", () => {
    const hex = "9f".repeat(32);
    expect(secretProblem(`say ${hex}`)).toMatch(/private key/);
    expect(secretProblem(`say 0x${hex.toUpperCase()}`)).toMatch(/private key/);
  });

  it("lets ordinary speech through", () => {
    for (const line of [
      "say hello there, would you like to trade the silver feather for the brass key?",
      "'I think the oracle wants all of us to stand in the circle and sing",
      "examine the old wooden chest",
      "say my lucky number is 0x1234abcd",
    ]) expect(secretProblem(line)).toBeNull();
    // eleven words is not a phrase
    expect(phraseRun("abandon ability able about above absent absorb abstract absurd abuse access")).toBe(11);
    expect(secretProblem("abandon ability able about above absent absorb abstract absurd abuse access")).toBeNull();
  });
});

describe("an exit is walked only by its name (WS-3)", () => {
  it("accepts the world's exit names and nothing else", () => {
    for (const ok of ["north", "portal", "clear", "trap-door", "up_2"]) expect(isExitName(ok)).toBe(true);
    for (const bad of ["", "North", "say hi", "tip 5", "a".repeat(17), "-x", "@sell"]) expect(isExitName(bad)).toBe(false);
  });
});
