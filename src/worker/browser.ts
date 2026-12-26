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

// The browser worker bundle lives at dist/worker/browser.js, the binaries in
// dist/wasm/. The worker unpacks them itself, because some static hosts have a
// limit of 25 MB per file, and not every host compresses .wasm files.
async function compile(name: string): Promise<WebAssembly.Module> {
  const url = new URL(`../wasm/${name}.gz`, import.meta.url);
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`failed to load ${name}.gz: HTTP ${response.status}`);
  }
  const wasm = response.body.pipeThrough(new DecompressionStream("gzip"));
  return WebAssembly.compileStreaming(
    new Response(wasm, { headers: { "Content-Type": "application/wasm" } }),
  );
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
