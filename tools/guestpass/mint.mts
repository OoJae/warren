// The minting tool: lends n guest passes from a pool and prints each one's
// code (or link) once, for handing to one person each, in private. It is
// `warren-guestpass mint` (services/guestpass), runnable from tools/.
//
//   GUESTPASS_NETWORK=local GUESTPASS_RPC=http://127.0.0.1:26657 \
//   GUESTPASS_SPONSOR_FILE=~/guestpass/judges.mnemonic GUESTPASS_STATE=~/guestpass/judges.state.json \
//   GUESTPASS_LIST=~/guestpass/judges.pool.json \
//     node tools/guestpass/mint.mts 3 --kind full --ttl 48h --app https://warren-bbn.pages.dev/
//
// Flags: --kind full|staged, --cap-ugnot <n>, --ttl <90m|48h|3d>, --accounts <n>,
// --app <url> (print links, not bare codes), --out <file> (write the codes to a
// new file, mode 600, instead of the terminal). Every GUESTPASS_* setting is in
// services/guestpass/README.md. A pool's state file may be used by one process
// at a time: mint from a pool the dispenser is not serving.

import { failure, main } from "../../services/guestpass/src/commands.ts";

main(["mint", ...process.argv.slice(2)]).then(
  (code) => { process.exitCode = code; },
  (e: unknown) => {
    const f = failure(e);
    process.stderr.write(`mint: ${f.message}\n`);
    process.exitCode = f.code;
  },
);
