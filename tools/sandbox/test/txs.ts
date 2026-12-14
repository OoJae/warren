// Transactions for the tests, encoded with the same libraries the web
// client signs with (@gnolang/tm2-js-client, @gnolang/gno-js-client, from
// the repository root's node_modules), so the filter's decoder is checked
// against an independent encoder.

import { MsgAddPackage, MsgCall } from "@gnolang/gno-js-client";
import { Tx } from "@gnolang/tm2-js-client";

export const ALICE = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
export const BOB = "g1gavapjl2k9uq87m0msy54d438s0f4jtv7u2qfs";

interface AnyMsg { type_url: string; value: Uint8Array }

export function addpkg(creator: string, path: string): AnyMsg {
  return {
    type_url: "/vm.m_addpkg",
    value: MsgAddPackage.encode({
      creator, send: "", max_deposit: "",
      package: { name: path.split("/").at(-2) ?? "room", path, files: [{ name: "room.gno", body: "package room\n" }] },
    }).finish(),
  };
}

export function call(caller: string, pkg: string, func: string, args: string[] = []): AnyMsg {
  return { type_url: "/vm.m_call", value: MsgCall.encode({ caller, send: "", max_deposit: "", pkg_path: pkg, func, args }).finish() };
}

export function raw(typeUrl: string): AnyMsg {
  return { type_url: typeUrl, value: new Uint8Array([10, 3, 97, 98, 99]) };
}

export function tx(msgs: AnyMsg[], gasWanted: bigint): Uint8Array {
  return Tx.encode({ messages: msgs, fee: { gas_wanted: gasWanted, gas_fee: "1000ugnot" }, signatures: [], memo: "" }).finish();
}

export function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}
