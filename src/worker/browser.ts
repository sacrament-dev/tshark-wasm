/// <reference lib="webworker" />
//
// Browser Web Worker entry. Use as:
//
//   const worker = new Worker(
//     new URL('@sacrament/tshark-wasm/worker', import.meta.url),
//     { type: 'module' },
//   );
//   const client = createClient(worker);
//
// The bundle is emitted by esbuild (see scripts/build-js.sh). tshark.js is
// inlined into the bundle; tshark.wasm is loaded from a sibling URL so the
// browser can stream-compile it without base64 inflation.

import type { Request } from "../rpc_schema";
import { makeHandler } from "./core";

// Resolved by an esbuild --alias to the Emscripten factory at build time.
// The runtime module shape is `module.exports = createTshark`, which esbuild
// re-exports as the default ESM export.
// eslint-disable-next-line @typescript-eslint/no-explicit-any, import/no-unresolved
import createTshark from "@tshark-wasm-factory";

// The browser worker bundle lives at dist/worker/browser.js; the wasm
// canonical location is dist/wasm/tshark.wasm. Resolve siblings rather
// than duplicating the 60 MB binary across the package.
const wasmUrl = new URL("../wasm/tshark.wasm", import.meta.url).href;
const handler = makeHandler({ factory: createTshark, wasmUrl });

self.addEventListener("message", async (event: MessageEvent<Request>) => {
  const response = await handler(event.data);
  self.postMessage(response);
});
