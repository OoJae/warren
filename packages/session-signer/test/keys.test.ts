import { PubKeySecp256k1 } from "@gnolang/tm2-js-client";
import { describe, expect, it } from "vitest";

import {
  addressFromPubKey, hdPath, isAddress, keyFromMnemonic, keyFromPrivate, newMnemonic, newSessionKey, normalizeMnemonic,
  pubKeyFromBase64, pubKeyFromBech32, toBase64,
} from "../src/index.ts";

// gnodev's well-known test1 account (public test vector, holds no real value).
const TEST1 = "source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast";
const TEST1_ADDR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

describe("keys", () => {
  it("derives gnokey's address from a mnemonic at m/44'/118'/0'/0/0", async () => {
    expect(hdPath()).toBe("m/44'/118'/0'/0/0");
    expect(hdPath(3)).toBe("m/44'/118'/0'/0/3");
    const k = await keyFromMnemonic(TEST1);
    expect(k.address).toBe(TEST1_ADDR);
    expect(addressFromPubKey(k.pub)).toBe(TEST1_ADDR);
    expect((await keyFromMnemonic(`  ${TEST1.toUpperCase()}  `)).address).toBe(TEST1_ADDR);
    expect((await keyFromMnemonic(TEST1, 1)).address).not.toBe(TEST1_ADDR);
  });

  it("refuses bad indexes, mnemonics and secrets", async () => {
    expect(() => hdPath(-1)).toThrow(RangeError);
    expect(() => hdPath(0x80000000)).toThrow(RangeError);
    expect(() => normalizeMnemonic("source bonus chronic")).toThrow(RangeError);
    await expect(keyFromMnemonic(TEST1.replace("roast", "toast"))).rejects.toThrow(RangeError);
    expect(() => keyFromPrivate(new Uint8Array(32))).toThrow(RangeError);
    expect(() => keyFromPrivate(new Uint8Array(31).fill(1))).toThrow(RangeError);
    expect(() => addressFromPubKey(new Uint8Array(65))).toThrow(RangeError);
  });

  it("makes fresh 24-word mnemonics and fresh session keys", async () => {
    const m = newMnemonic();
    expect(m.split(" ")).toHaveLength(24);
    expect(normalizeMnemonic(m)).toBe(m);
    expect(isAddress((await keyFromMnemonic(m)).address)).toBe(true);
    const a = newSessionKey();
    const b = newSessionKey();
    expect(a.priv).toHaveLength(32);
    expect(a.pub).toHaveLength(33);
    expect(a.address).not.toBe(b.address);
    expect(keyFromPrivate(a.priv)).toEqual(a);
  });

  it("checks addresses", () => {
    expect(isAddress(TEST1_ADDR)).toBe(true);
    expect(isAddress(TEST1_ADDR.toUpperCase())).toBe(false);
    expect(isAddress(TEST1_ADDR.slice(0, -1) + (TEST1_ADDR.endsWith("5") ? "6" : "5"))).toBe(false); // checksum
    expect(isAddress(TEST1_ADDR, "cosmos")).toBe(false);
    expect(isAddress("g1")).toBe(false);
    expect(isAddress("")).toBe(false);
  });

  it("reads public keys as Adena (raw) and as an Any value (proto-wrapped)", () => {
    const k = newSessionKey();
    expect(pubKeyFromBase64(toBase64(k.pub))).toEqual(k.pub);
    expect(pubKeyFromBase64(toBase64(PubKeySecp256k1.encode({ key: k.pub }).finish()))).toEqual(k.pub);
    expect(() => pubKeyFromBase64(toBase64(new Uint8Array(33)))).toThrow(RangeError);
    expect(() => pubKeyFromBase64("")).toThrow();
  });

  it("reads gnokey's gpub form of a public key", async () => {
    // test1's key as `gnokey list` prints it
    const gpub = "gpub1pgfj7ard9eg82cjtv4u4xetrwqer2dntxyfzxz3pq0skzdkmzu0r9h6gny6eg8c9dc303xrrudee6z4he4y7cs5rnjwmyf40yaj";
    const pub = pubKeyFromBech32(gpub);
    expect(addressFromPubKey(pub)).toBe(TEST1_ADDR);
    expect(pub).toEqual((await keyFromMnemonic(TEST1)).pub);
    expect(() => pubKeyFromBech32(TEST1_ADDR)).toThrow(RangeError);
    expect(() => pubKeyFromBech32(gpub.slice(0, -1) + "q")).toThrow(RangeError);
    expect(() => pubKeyFromBech32("")).toThrow(RangeError);
  });
});
