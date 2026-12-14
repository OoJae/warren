import {
  MsgAddPackage, MsgCall, MsgCreateSession, MsgRevokeSession, decodeTxMessages, secp256k1PubKeyToAny,
} from "@gnolang/gno-js-client";
import { sortedJsonStringify } from "@gnolang/tm2-js-client";
import { describe, expect, it } from "vitest";

import {
  MAX_DEPOSIT, MAX_SPEND_PERIOD, addPackageMessage, adenaKey, aminoMessage, callMessage, carriesCode, encodeMessage, fromBase64,
  grantMessage, newSessionKey, revokeMessage, signBytes, signTx, signerOf, toBase64, type GrantParams,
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

const ROOM = "gno.land/r/nym-warren001/e2e/lantern/v1";
const gnomod = { name: "gnomod.toml", body: `module = "${ROOM}"\ngno = "0.9"\n` };
const roomFiles = [gnomod, { name: "lantern.gno", body: "package lantern\n\n// <b>&amp;</b> \u2028 é\nfunc init() {}\n" }];

describe("addPackageMessage", () => {
  it("is Adena's /vm.m_addpkg shape, with no coins sent and the deposit cap set", () => {
    const m = addPackageMessage(MASTER, ROOM, "lantern", roomFiles, "5000000ugnot");
    expect(m).toEqual({
      type: "/vm.m_addpkg",
      value: { creator: MASTER, send: "", max_deposit: "5000000ugnot", package: { name: "lantern", path: ROOM, files: roomFiles } },
    });
    expect(signerOf(m)).toBe(MASTER);
    expect(carriesCode(m)).toBe(true);
    expect(carriesCode(callMessage(MASTER, WORLD, "Do", ["look"]))).toBe(false);
  });

  it("refuses what the chain would refuse, and bodies JS and Go would sign differently", () => {
    const ok = { creator: MASTER, path: ROOM, name: "lantern", files: roomFiles, deposit: "5000000ugnot" };
    const bad: Partial<typeof ok>[] = [
      { creator: "g1nope" },
      { path: "gno.land/r/Bad/x" },
      { path: "example.com/r/x" },
      { path: "gno.land/r/" },
      { name: "Lantern" },
      { name: "1x" },
      { files: [] },
      { files: [gnomod, gnomod] },
      { files: [{ name: "../x.gno", body: "" }] },
      { files: [{ name: "x.gno", body: "package x\b" }] },
      { files: [{ name: "x.gno", body: "package x\f" }] },
      { files: [{ name: "x.gno", body: "package x\u0000" }] },
      { deposit: "" },
      { deposit: "5000000" },
    ];
    for (const b of bad) {
      const v = { ...ok, ...b };
      expect(() => addPackageMessage(v.creator, v.path, v.name, v.files, v.deposit), JSON.stringify(b)).toThrow(RangeError);
    }
    // tab, newline and carriage return are fine
    expect(() => addPackageMessage(MASTER, ROOM, "lantern", [{ name: "a.gno", body: "package lantern\r\n\tx\n" }], "1ugnot")).not.toThrow();
  });

  it("sorts the files by name, bytewise, as the chain requires", () => {
    // tm2's MemPackage.ValidateBasic refuses unsorted files. The Workshop hands over [gnomod.toml, <name>.gno],
    // so every room named before "gnomod.toml" (the default template's "cellar", and "garden") was refused.
    const names = (m: AdenaMessage): string[] => (m.type === "/vm.m_addpkg" ? m.value.package.files.map((f) => f.name) : []);
    for (const name of ["cellar", "garden", "vault", "lodge", "study", "stair", "safe"]) {
      const path = `gno.land/r/${MASTER}/${name}/v1`;
      const asWritten = [{ name: "gnomod.toml", body: `module = "${path}"\ngno = "0.9"\n` }, { name: `${name}.gno`, body: `package ${name}\n` }];
      const want = name < "gnomod" ? [`${name}.gno`, "gnomod.toml"] : ["gnomod.toml", `${name}.gno`];
      expect(names(addPackageMessage(MASTER, path, name, asWritten, "1ugnot")), name).toEqual(want);
      // the caller's list is left as it was (the Workshop reads its files by position)
      expect(asWritten.map((f) => f.name)).toEqual(["gnomod.toml", `${name}.gno`]);
    }
    // Go compares strings by byte: upper case, then "_", then lower case; "." before "_"
    const mixed = ["b.gno", "a_test.gno", "B.gno", "a.toml", "_a.gno", "a.gno"].map((name) => ({ name, body: "package lantern\n" }));
    expect(names(addPackageMessage(MASTER, ROOM, "lantern", mixed, "1ugnot"))).toEqual(["B.gno", "_a.gno", "a.gno", "a.toml", "a_test.gno", "b.gno"]);
  });

  it("refuses to encode a hand-built message whose files are out of order", () => {
    const unsorted: AdenaMessage = {
      type: "/vm.m_addpkg",
      value: {
        creator: MASTER, send: "", max_deposit: "1ugnot",
        package: { name: "cellar", path: `gno.land/r/${MASTER}/cellar/v1`, files: [{ name: "gnomod.toml", body: "" }, { name: "cellar.gno", body: "package cellar\n" }] },
      },
    };
    expect(() => encodeMessage(unsorted)).toThrow(/sorted by name/u);
    expect(() => signTx({ msgs: [unsorted], gasWanted: 1n, feeUgnot: 1n, memo: "" }, key, { chainId: "dev", accountNumber: "1", sequence: "0" })).toThrow(RangeError);
  });

  it("encodes like gno-js-client's MsgAddPackage, with no package type", () => {
    const m = addPackageMessage(MASTER, ROOM, "lantern", roomFiles, "5000000ugnot");
    expect(encodeMessage(m).value).toEqual(MsgAddPackage.encode(MsgAddPackage.create({
      creator: MASTER, send: "", max_deposit: "5000000ugnot", package: { name: "lantern", path: ROOM, files: roomFiles },
    })).finish());
    expect(MsgAddPackage.decode(encodeMessage(m).value).package?.type).toBeUndefined();
  });

  it("signs Go's escapes for <, >, & and U+2028 inside a file body", () => {
    const m = addPackageMessage(MASTER, ROOM, "lantern", roomFiles, "5000000ugnot");
    const bytes = new TextDecoder().decode(signBytes(
      { msgs: [m], gasWanted: 40_000_000n, feeUgnot: 40_000n, memo: "" }, { chainId: "dev", accountNumber: "1", sequence: "2" },
    ));
    expect(bytes).toContain("\\u003cb\\u003e\\u0026amp;\\u003c/b\\u003e \\u2028 é");
    expect(bytes).toContain('"max_deposit":"5000000ugnot"');
    expect(bytes).toContain('"send":""');
    expect(bytes).not.toContain('"type"');
  });
});

const samples: [string, AdenaMessage][] = [
  ["m_call", callMessage(MASTER, WORLD, "Do", ["'hi <b>&</b> é"])],
  ["m_call without args", callMessage(MASTER, WORLD, "Leave", [])],
  ["m_call with send", callMessage(MASTER, WORLD, "Tip", ["threshold"], "1000ugnot")],
  ["create_session", grantMessage(grant)],
  ["create_session without a period", grantMessage({ ...grant, spendPeriodSec: 0 })],
  ["revoke_session", revokeMessage(MASTER, key.pub)],
  ["addpkg", addPackageMessage(MASTER, ROOM, "lantern", roomFiles, "5000000ugnot")],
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
