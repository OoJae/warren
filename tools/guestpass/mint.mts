// The minting tool: lends n guest passes from a pool and prints each one's
// code (or link) once, for handing to one person each, in private. It is
// `warren-guestpass mint` (services/guestpass), runnable from tools/.
//
// For the Onyx test network (or a local gnodev) only: the pool's accounts are
// team-funded, so they are not users and are left out of every count.
//
//   GUESTPASS_NETWORK=onyx \
//   GUESTPASS_SPONSOR_FILE=~/guestpass/onyx.mnemonic GUESTPASS_STATE=~/guestpass/onyx.state.json \
//   GUESTPASS_LIST=~/guestpass/onyx.pool.json \
//     node tools/guestpass/mint.mts 3 --kind full --ttl 48h --app <web client URL>
//
// Flags: --kind full|staged, --cap-ugnot <n>, --ttl <90m|48h|3d>, --accounts <n>,
// --app <url> (print links, not bare codes), --out <file> (append each code to
// a new file, mode 600, as its pass is lent, instead of the terminal). A full
// pass plays the whole Star Chart; a staged one starts with two of its three
// puzzles solved by the pool. Every GUESTPASS_* setting is in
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
