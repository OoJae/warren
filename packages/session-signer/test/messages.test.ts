import {
  MsgCall, MsgCreateSession, MsgRevokeSession, decodeTxMessages, secp256k1PubKeyToAny,
} from "@gnolang/gno-js-client";
import { sortedJsonStringify } from "@gnolang/tm2-js-client";
import { describe, expect, it } from "vitest";

import {
  MAX_DEPOSIT, MAX_SPEND_PERIOD, adenaKey, aminoMessage, callMessage, encodeMessage, fromBase64, grantMessage, newSessionKey,
  revokeMessage, signerOf, toBase64, type GrantParams,
} from "../src/index.ts";
import type { AdenaMessage } from "../src/types.ts";
import { MASTER, WORLD } from "./helpers.ts";

const key = newSessionKey();
const grant: GrantParams = {
  master: MASTER, sessionPub: key.pub, worldPath: WORLD, spendLimitUgnot: 5_000_000n, spendPeriodSec: 86_400, expiresAt: 1_800_000_000,
};

describe("grantMessage", () => {
  it("scopes a session to the world realm, in Adena's shape", () => {
    expect(grantMessage(grant)).toEqual({
      type: "/auth.m_create_session",
      value: {
        creator: MASTER,
        session_key: { type_url: "/tm.PubKeySecp256k1", value: toBase64(Uint8Array.of(0x0a, 0x21, ...key.pub)) },
        expires_at: "1800000000",
        allow_paths: [`vm/exec:${WORLD}`],
        spend_limit: "5000000ugnot",
        spend_period: "86400",
      },
    });
    expect(signerOf(grantMessage(grant))).toBe(MASTER);
  });

  it("refuses what the chain would refuse, or what would widen the grant", () => {
    const bad: Partial<GrantParams>[] = [
      { master: "g1notanaddress" },
      { worldPath: "gno.land/p/nym-warren001/kit/v1" },
      { worldPath: "gno.land/r/x/*" },
      { worldPath: "" },
      { spendLimitUgnot: 0n },
      { spendPeriodSec: MAX_SPEND_PERIOD + 1 },
      { spendPeriodSec: -1 },
      { spendPeriodSec: 1.5 },
      { expiresAt: 0 },
      { sessionPub: new Uint8Array(33) },
      { sessionPub: key.priv },
    ];
    for (const b of bad) expect(() => grantMessage({ ...grant, ...b }), JSON.stringify(b, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v))).toThrow(RangeError);
  });

  it("adenaKey is the Any value Adena expects", () => {
    expect(fromBase64(adenaKey(key.pub).value)).toEqual(secp256k1PubKeyToAny(key.pub).value);
  });
});

describe("callMessage", () => {
  it("always carries the deposit cap and never [] for coins", () => {
    const m = callMessage(MASTER, WORLD, "Do", ["look"]);
    expect(m).toEqual({
      type: "/vm.m_call",
      value: { caller: MASTER, send: "", max_deposit: MAX_DEPOSIT, pkg_path: WORLD, func: "Do", args: ["look"] },
    });
    expect(MAX_DEPOSIT).toBe("500000ugnot");
  });
});

const samples: [string, AdenaMessage][] = [
  ["m_call", callMessage(MASTER, WORLD, "Do", ["'hi <b>&</b> é"])],
  ["m_call without args", callMessage(MASTER, WORLD, "Leave", [])],
  ["m_call with send", callMessage(MASTER, WORLD, "Tip", ["threshold"], "1000ugnot")],
  ["create_session", grantMessage(grant)],
  ["create_session without a period", grantMessage({ ...grant, spendPeriodSec: 0 })],
  ["revoke_session", revokeMessage(MASTER, key.pub)],
];

describe("encodeMessage and aminoMessage", () => {
  it.each(samples)("%s matches gno-js-client byte for byte", (_name, m) => {
    const any = encodeMessage(m);
    expect(any.type_url).toBe(m.type);
    // The amino JSON that goes into the sign bytes equals gno-js-client's decoder's.
    const [decoded] = decodeTxMessages([any]);
    expect(sortedJsonStringify(aminoMessage(m))).toBe(sortedJsonStringify(decoded));
  });

  it("encodes like gno-js-client's own encoders", () => {
    const call = callMessage(MASTER, WORLD, "Do", ["look"]);
    expect(encodeMessage(call).value).toEqual(MsgCall.encode(MsgCall.create({
      caller: MASTER, send: "", max_deposit: MAX_DEPOSIT, pkg_path: WORLD, func: "Do", args: ["look"],
    })).finish());
    expect(encodeMessage(grantMessage(grant)).value).toEqual(MsgCreateSession.encode(MsgCreateSession.create({
      creator: MASTER, session_key: secp256k1PubKeyToAny(key.pub), expires_at: 1_800_000_000n,
      allow_paths: [`vm/exec:${WORLD}`], spend_limit: "5000000ugnot", spend_period: 86_400n,
    })).finish());
    expect(encodeMessage(revokeMessage(MASTER, key.pub)).value).toEqual(MsgRevokeSession.encode(MsgRevokeSession.create({
      creator: MASTER, session_key: secp256k1PubKeyToAny(key.pub),
    })).finish());
  });

  it("refuses malformed calls before signing", () => {
    const base = callMessage(MASTER, WORLD, "Do", ["look"]);
    if (base.type !== "/vm.m_call") throw new Error("unreachable");
    const bad = [
      { ...base.value, send: "[]" },
      { ...base.value, max_deposit: "500000" },
      { ...base.value, caller: "g1nope" },
      { ...base.value, func: "Do()" },
      { ...base.value, pkg_path: "gno.land/p/demo/avl" },
    ];
    for (const value of bad) expect(() => encodeMessage({ type: "/vm.m_call", value })).toThrow(RangeError);
  });
});
