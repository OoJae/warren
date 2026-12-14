import { newSessionKey } from "@warren/session-signer";
import { describe, expect, it } from "vitest";
import { encodePassCode, parsePassCode, passLink } from "../src/codes.ts";

describe("pass codes", () => {
  const key = newSessionKey();
  const master = newSessionKey().address;

  it("round-trips a code and a link, and the link keeps the code in the fragment", () => {
    const code = encodePassCode("gnoland-1", master, key);
    expect(code).toMatch(/^wgp1\.gnoland-1\.g1[a-z0-9]{38}\.[A-Za-z0-9_-]{43}$/u);
    const link = passLink("https://warren.example/play?x=1", code);
    expect(new URL(link).hash).toBe(`#guestpass=${code}`);
    for (const s of [code, link, `  ${code}\n`]) {
      const p = parsePassCode(s);
      expect(p.chainId).toBe("gnoland-1");
      expect(p.master).toBe(master);
      expect(p.key.address).toBe(key.address);
    }
  });

  it("refuses anything malformed", () => {
    const good = encodePassCode("dev", master, key);
    const bad = [
      "", "wgp2.dev.x.y", good.replace("wgp1.dev", "wgp1.DEV"), good.replace(master, master.toUpperCase()), good.slice(0, -1),
      `${good}.extra`, good.replace(/\.[^.]+$/u, `.${"A".repeat(43)}`).replace("A", "!"),
    ];
    for (const b of bad) expect(() => parsePassCode(b), b).toThrow(RangeError);
    expect(() => parsePassCode(good.replace(/\.[^.]+$/u, `.${"A".repeat(43)}`))).toThrow(); // the zero key is not a valid secret
    expect(() => encodePassCode("bad.chain", master, key)).toThrow(RangeError);
  });
});
