import type { TsharkFactory, TsharkModule } from "./tshark-types";

/** Fetches and compiles a program's .wasm binary. */
export type CompileWasm = () => Promise<WebAssembly.Module>;

export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  module: TsharkModule;
}

/**
 * One Emscripten-built command line program (tshark or text2pcap).
 *
 * callMain() leaves the module in a post-exit state that's not safe to call
 * again: registered dissectors, memory and static state are all soiled. So
 * every run gets a fresh instance. Compiling the binary is the expensive
 * step (tshark.wasm is ~70 MB), so the compiled WebAssembly.Module is kept
 * and only instantiated again.
 */
export class WasmProgram {
  private compiled?: Promise<WebAssembly.Module>;

  constructor(
    private readonly factory: TsharkFactory,
    private readonly compile: CompileWasm,
  ) {}

  /** Download and compile ahead of the first run. A failure is not cached,
   *  so a dropped connection can be retried. */
  load(): Promise<WebAssembly.Module> {
    this.compiled ??= this.compile().catch((e: unknown) => {
      this.compiled = undefined;
      throw e;
    });
    return this.compiled;
  }

  /** Mount the given files into MEMFS and run the program with `args`. */
  async run(
    args: readonly string[],
    files: Record<string, Uint8Array> = {},
  ): Promise<RunResult> {
    const wasm = await this.load();
    const stdout: string[] = [];
    const stderr: string[] = [];

    const module = await new Promise<TsharkModule>((resolve, reject) => {
      this.factory({
        print: (line) => stdout.push(line, "\n"),
        printErr: (line) => stderr.push(line, "\n"),
        instantiateWasm: (imports, onSuccess) => {
          WebAssembly.instantiate(wasm, imports).then(
            (instance) => onSuccess(instance, wasm),
            reject,
          );
          return {};
        },
      }).then(resolve, reject);
    });

    for (const [path, bytes] of Object.entries(files)) {
      const slash = path.lastIndexOf("/");
      if (slash > 0) module.FS.mkdirTree(path.slice(0, slash));
      module.FS.writeFile(path, bytes);
    }

    const exitCode = module.callMain([...args]);
    return { exitCode, stdout: stdout.join(""), stderr: stderr.join(""), module };
  }
}
