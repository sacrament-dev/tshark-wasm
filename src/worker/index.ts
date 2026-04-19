// Node worker_threads entry. Browser entry lives in ./browser.ts.

import * as path from "node:path";
import { parentPort } from "node:worker_threads";
import type { Request } from "../rpc_schema";
import { makeHandler } from "./core";
import type { TsharkFactory } from "./tshark-types";

if (!parentPort) {
  throw new Error(
    "tshark-wasm worker must be spawned via Node's worker_threads",
  );
}

// Resolve the Emscripten factory at runtime. Built assets live in
// dist/wasm/tshark.{js,wasm}; the `require` expression is intentionally
// variable so tsc doesn't try to resolve the path at typecheck time.
const factoryPath = path.join(__dirname, "..", "wasm", "tshark.js");
const wasmPath = path.join(__dirname, "..", "wasm", "tshark.wasm");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const factory: TsharkFactory = require(factoryPath);

const handler = makeHandler({ factory, wasmUrl: wasmPath });

parentPort.on("message", async (msg: Request) => {
  parentPort!.postMessage(await handler(msg));
});
