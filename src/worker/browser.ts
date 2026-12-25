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
// The bundle is emitted by esbuild (see scripts/build-js.sh). The
// Emscripten loaders are inlined into the bundle; the .wasm binaries are
// loaded from sibling URLs so the browser can stream-compile them without
// base64 inflation.

import type { Request } from "../rpc_schema";
import { makeHandler } from "./core";

// Resolved by esbuild --alias to the Emscripten factories at build time.
// The runtime module shape is `module.exports = createTshark`, which esbuild
// re-exports as the default ESM export.
import createText2pcap from "@text2pcap-wasm-factory";
import createSharkd from "@sharkd-wasm-factory";
import createTshark from "@tshark-wasm-factory";

// The browser worker bundle lives at dist/worker/browser.js; the canonical
// wasm location is dist/wasm/. Resolve siblings rather than duplicating the
// 70 MB binary across the package.
async function compile(name: string): Promise<WebAssembly.Module> {
  const url = new URL(`../wasm/${name}`, import.meta.url);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`failed to load ${name}: HTTP ${response.status}`);
  }
  // compileStreaming insists on the application/wasm MIME type, which not
  // every static host sends.
  if (response.headers.get("Content-Type")?.startsWith("application/wasm")) {
    return WebAssembly.compileStreaming(response);
  }
  return WebAssembly.compile(await response.arrayBuffer());
}

const handler = makeHandler({
  tshark: { factory: createTshark, compile: () => compile("tshark.wasm") },
  sharkd: { factory: createSharkd, compile: () => compile("sharkd.wasm") },
  text2pcap: {
    factory: createText2pcap,
    compile: () => compile("text2pcap.wasm"),
  },
});

self.addEventListener("message", async (event: MessageEvent<Request>) => {
  const response = await handler(event.data);
  self.postMessage(response);
});
