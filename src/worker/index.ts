// Node worker_threads entry. Browser entry lives in ./browser.ts.

import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { parentPort } from "node:worker_threads";
import type { Request } from "../rpc_schema";
import { makeHandler, type ProgramSource } from "./core";
import type { TsharkFactory } from "./tshark-types";

if (!parentPort) {
  throw new Error(
    "tshark-wasm worker must be spawned via Node's worker_threads",
  );
}

// Built assets live in dist/wasm/. The `require` expression is intentionally
// variable so tsc doesn't try to resolve the path at typecheck time.
const wasmDir = path.join(__dirname, "..", "wasm");

function source(name: "tshark" | "sharkd" | "text2pcap"): ProgramSource {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const factory: TsharkFactory = require(path.join(wasmDir, `${name}.js`));
  return {
    factory,
    compile: async () =>
      WebAssembly.compile(await readFile(path.join(wasmDir, `${name}.wasm`))),
  };
}

const handler = makeHandler({
  tshark: source("tshark"),
  sharkd: source("sharkd"),
  text2pcap: source("text2pcap"),
});

parentPort.on("message", async (msg: Request) => {
  parentPort!.postMessage(await handler(msg));
});
