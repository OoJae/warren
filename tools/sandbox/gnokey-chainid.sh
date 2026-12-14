#!/usr/bin/env bash
# gnokey with "-chainid dev" replaced by $SANDBOX_CHAIN_ID. tools/launch.sh
# (through tools/chain.sh) names a local chain "dev"; the sandbox runs under
# its own chain id, so the launch is run with GNOKEY pointing here and every
# other argument is passed on unchanged. SANDBOX_GNOKEY is the real binary.
set -euo pipefail
: "${SANDBOX_CHAIN_ID:?set SANDBOX_CHAIN_ID}"
: "${SANDBOX_GNOKEY:?set SANDBOX_GNOKEY to the real gnokey}"
args=()
prev=
for a in "$@"; do
  if [ "$prev" = -chainid ] && [ "$a" = dev ]; then a=$SANDBOX_CHAIN_ID; fi
  args+=("$a")
  prev=$a
done
exec "$SANDBOX_GNOKEY" ${args[@]+"${args[@]}"}
