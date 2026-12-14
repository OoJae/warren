#!/usr/bin/env node
// warren-guestpass: see src/commands.ts for the commands.

import { failure, main } from "./commands.ts";

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e: unknown) => {
    const f = failure(e);
    process.stderr.write(`warren-guestpass: ${f.message}\n`);
    process.exitCode = f.code;
  },
);
