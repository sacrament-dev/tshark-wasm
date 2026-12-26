#!/usr/bin/env bash
# Build the TypeScript worker/client (Node CJS) and the browser Worker bundle
# (ESM via esbuild), then stage WASM artifacts into dist/.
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

echo "==> tsc emit (Node CJS)"
rm -rf "$DIST"
npx tsc -p tsconfig.build.json

echo "==> esbuild bundle (browser ESM)"
mkdir -p "$DIST/worker"
# --platform=browser hard-fails if any Node-only module sneaks into the
# import graph. Tshark.js is resolved via the synthetic '@tshark-wasm-factory'
# alias to the Emscripten output; locateFile in browser.ts points the loader
# at the .wasm sibling.
#
# Emscripten's tshark.js carries Node fallback paths (node:fs, node:crypto, etc.)
# guarded by ENVIRONMENT_IS_NODE. Alias them to an empty stub so esbuild
# can resolve them; they're never called at runtime in a browser worker.
NODE_STUB="$ROOT/scripts/empty-stub.js"
npx esbuild src/worker/browser.ts \
  --bundle \
  --platform=browser \
  --format=esm \
  --target=es2022 \
  --minify \
  --sourcemap \
  --outfile="$DIST/worker/browser.js" \
  "--alias:@tshark-wasm-factory=$WASM_SRC/tshark.js" \
  "--alias:@sharkd-wasm-factory=$WASM_SRC/sharkd.js" \
  "--alias:@text2pcap-wasm-factory=$WASM_SRC/text2pcap.js" \
  "--alias:node:fs=$NODE_STUB" \
  "--alias:node:path=$NODE_STUB" \
  "--alias:ws=$NODE_STUB" \
  "--alias:node:crypto=$NODE_STUB" \
  "--alias:node:url=$NODE_STUB" \
  "--alias:node:vm=$NODE_STUB" \
  "--alias:node:worker_threads=$NODE_STUB"

echo "==> copying wasm assets"
mkdir -p "$DIST/wasm"
for program in tshark sharkd text2pcap; do
  cp -f "$WASM_SRC/$program.js" "$WASM_SRC/$program.wasm" "$DIST/wasm/"
  # For the browser worker.
  gzip -9 -n -k "$DIST/wasm/$program.wasm" &
done
wait

echo "==> done"
ls -la "$DIST" "$DIST/worker" "$DIST/wasm"
