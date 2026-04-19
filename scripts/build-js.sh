#!/usr/bin/env bash
# Build the TypeScript worker/client and stage the WASM artifacts into dist/.
#
# Prerequisites:
#   - `npm install` has been run (devDependencies available)
#   - `make wireshark` has produced build/wireshark/run/tshark.{js,wasm}

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DIST="$ROOT/dist"
WASM_SRC="$ROOT/build/wireshark/run"

if [[ ! -f "$WASM_SRC/tshark.js" ]]; then
  echo "error: $WASM_SRC/tshark.js missing; run 'make wireshark' first" >&2
  exit 1
fi

echo "==> tsc emit"
rm -rf "$DIST"
npx tsc

echo "==> copying wasm assets"
mkdir -p "$DIST/wasm"
cp -f "$WASM_SRC/tshark.js" "$DIST/wasm/tshark.js"
cp -f "$WASM_SRC/tshark.wasm" "$DIST/wasm/tshark.wasm"
cp -f "$WASM_SRC/text2pcap.js" "$DIST/wasm/text2pcap.js"
cp -f "$WASM_SRC/text2pcap.wasm" "$DIST/wasm/text2pcap.wasm"

echo "==> done"
ls -la "$DIST"
