// Shared worker wiring: takes a tshark factory + wasm URL and returns a
// Promise-based handler for Request → Response. Both the Node and browser
// entries are thin shells around this.

import type { Request, Response } from "../rpc_schema";
import { handle } from "./dispatcher";
import { TsharkSession } from "./tshark-session";
import type { TsharkFactory } from "./tshark-types";

export interface WorkerCoreOptions {
  factory: TsharkFactory;
  /** Absolute or relative URL/path the Emscripten loader should fetch the
   *  .wasm binary from. Required when the factory is bundled separately
   *  from its .wasm sibling (true for both Node and browser entries). */
  wasmUrl: string;
}

export function makeHandler(
  opts: WorkerCoreOptions,
): (req: Request) => Promise<Response> {
  const session = new TsharkSession({
    factory: opts.factory,
    locateFile: (name) => (name.endsWith(".wasm") ? opts.wasmUrl : name),
  });
  return (req) => handle(req, session);
}
