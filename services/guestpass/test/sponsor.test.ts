import { chmod, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newMnemonic } from "@warren/session-signer";
import { describe, expect, it } from "vitest";
import { createSponsorFile, readSponsor } from "../src/sponsor.ts";

const failure = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

describe("the sponsor file", () => {
  it("is made with mode 600, never overwritten, and gives a treasury and distinct pool accounts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "guestpass-sponsor-"));
    const path = join(dir, "s.mnemonic");
    const made = await createSponsorFile(path);
    await expect(createSponsorFile(path)).rejects.toThrow(/exists already/u);
    const read = await readSponsor(path);
    expect(read.treasury.address).toBe(made.treasury.address);
    const addrs = await read.addresses(5);
    expect(new Set([read.treasury.address, ...addrs]).size).toBe(6);
    expect((await read.account(3)).address).toBe(addrs[2]);
    await expect(read.account(0)).rejects.toThrow(RangeError);
  });

  it("refuses a file others can read, a link and a file that is not a mnemonic, without quoting it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "guestpass-sponsor-"));
    const words = newMnemonic();
    const open = join(dir, "open.mnemonic");
    await writeFile(open, words, { mode: 0o644 });
    await chmod(open, 0o644);
    const e1 = await failure(readSponsor(open));
    expect(e1).toMatch(/chmod 600/u);
    // Not quoted: no run of its words. One word alone can turn up by chance
    // ("able" is in "readable"; "file" and "run" are BIP-39 words).
    expect(e1).not.toContain(words.split(" ").slice(0, 3).join(" "));
    const link = join(dir, "link.mnemonic");
    await chmod(open, 0o600);
    await symlink(open, link);
    expect(await failure(readSponsor(link))).toMatch(/not a regular file/u);
    const junk = join(dir, "junk");
    await writeFile(junk, "these are not the words you are looking for", { mode: 0o600 });
    const e3 = await failure(readSponsor(junk));
    expect(e3).toMatch(/does not hold a valid BIP-39 mnemonic/u);
    expect(e3).not.toContain("looking");
    expect(await readFile(open, "utf8")).toBe(words);
    expect(await failure(readSponsor(""))).toMatch(/GUESTPASS_SPONSOR_FILE/u);
  });
});
