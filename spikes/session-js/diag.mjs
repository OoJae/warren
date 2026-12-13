import { MsgCall } from "@gnolang/gno-js-client";
const msg = { caller: "g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s", send: [], max_deposit: [], pkg_path: "gno.land/r/nym-warren001/spike/world/v1", func: "Do", args: ["gno.land/r/nym-warren001/spike/echo/v1", "look"] };
const b = MsgCall.encode(msg).finish();
// minimal proto field walker
let i = 0; const out = [];
const varint = () => { let x = 0, s = 0, c; do { c = b[i++]; x |= (c & 0x7f) << s; s += 7; } while (c & 0x80); return x; };
while (i < b.length) { const k = varint(); const f = k >> 3, w = k & 7; if (w === 2) { const l = varint(); out.push(`field ${f} len ${l}: ${Buffer.from(b.slice(i, i + l)).toString()}`); i += l; } else if (w === 0) { out.push(`field ${f} varint ${varint()}`); } else { out.push(`field ${f} wire ${w}`); break; } }
console.log(b.length, "bytes"); console.log(out.join("\n"));
console.log(Object.keys(MsgCall.fromPartial ? MsgCall.fromPartial({}) : {}));
