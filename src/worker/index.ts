// Node worker_threads entry for the tshark-wasm worker.
//
// Browser Worker entry lives in a separate file (M3.2) because the hosting
// APIs differ (self.onmessage vs parentPort). The dispatcher is shared.

import * as path from "node:path";
import { parentPort } from "node:worker_threads";
import type { Request, Response } from "../rpc_schema";
import { handle } from "./dispatcher";
import { TsharkSession } from "./tshark-session";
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

const session = new TsharkSession({
  factory,
  // Emscripten's default locateFile fetches the wasm relative to its own
  // script URL, which isn't what we want when the factory is loaded via
  // `require()` from a different dir at runtime. Pin the absolute path.
  locateFile: (name) => (name.endsWith(".wasm") ? wasmPath : name),
});

parentPort.on("message", async (msg: Request) => {
  const response: Response = await handle(msg, session);
  parentPort!.postMessage(response);
});
