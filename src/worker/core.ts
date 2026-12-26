// Shared worker wiring: takes the Emscripten factories plus a way to
// compile their .wasm binaries, and returns a Promise-based handler for
// Request → Response. Both the Node and browser entries are thin shells
// around this.

import type { Request, Response } from "../rpc_schema";
import { handle } from "./dispatcher";
import { CaptureStore } from "./capture-store";
import { type CompileWasm, WasmProgram } from "./program";
import { TsharkSession } from "./tshark-session";
import type { TsharkFactory } from "./tshark-types";

export interface ProgramSource {
  factory: TsharkFactory;
  compile: CompileWasm;
}

export interface WorkerCoreOptions {
  tshark: ProgramSource;
  sharkd: ProgramSource;
  text2pcap: ProgramSource;
}

export function makeHandler(
  opts: WorkerCoreOptions,
): (req: Request) => Promise<Response> {
  const captures = new CaptureStore(
    new WasmProgram(opts.sharkd.factory, opts.sharkd.compile),
  );
  const session = new TsharkSession({
    tshark: new WasmProgram(opts.tshark.factory, opts.tshark.compile),
    text2pcap: new WasmProgram(opts.text2pcap.factory, opts.text2pcap.compile),
  });
  return (req) => handle(req, session, captures);
}
