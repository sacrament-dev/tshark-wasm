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
# Emscripten's tshark.js carries Node fallback paths (fs/path/ws/etc.)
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
  "--alias:fs=$NODE_STUB" \
  "--alias:path=$NODE_STUB" \
  "--alias:ws=$NODE_STUB" \
  "--alias:crypto=$NODE_STUB" \
  "--alias:url=$NODE_STUB" \
  "--alias:vm=$NODE_STUB" \
  "--alias:worker_threads=$NODE_STUB"

echo "==> copying wasm assets"
mkdir -p "$DIST/wasm"
cp -f "$WASM_SRC/tshark.js" "$DIST/wasm/tshark.js"
cp -f "$WASM_SRC/tshark.wasm" "$DIST/wasm/tshark.wasm"
cp -f "$WASM_SRC/text2pcap.js" "$DIST/wasm/text2pcap.js"
cp -f "$WASM_SRC/text2pcap.wasm" "$DIST/wasm/text2pcap.wasm"

# The browser bundle does `new URL('./tshark.wasm', import.meta.url)`, so the
# wasm needs to live next to the bundle, not just under dist/wasm/.
cp -f "$WASM_SRC/tshark.wasm" "$DIST/worker/tshark.wasm"

echo "==> done"
ls -la "$DIST" "$DIST/worker" "$DIST/wasm"
