import type {
  TsharkFactory,
  TsharkFactoryOptions,
  TsharkModule,
} from "./tshark-types";

/** Fetches and compiles a program's .wasm binary. */
export type CompileWasm = () => Promise<WebAssembly.Module>;

export type OutputHandlers = Pick<TsharkFactoryOptions, "print" | "printErr">;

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

  /** Create an instance that hasn't run yet. */
  async instantiate(output: OutputHandlers): Promise<TsharkModule> {
    const wasm = await this.load();
    return new Promise<TsharkModule>((resolve, reject) => {
      this.factory({
        ...output,
        instantiateWasm: (imports, onSuccess) => {
          WebAssembly.instantiate(wasm, imports).then(
            (instance) => onSuccess(instance, wasm),
            reject,
          );
          return {};
        },
      }).then(resolve, reject);
    });
  }

  /** Mount the given files into MEMFS and run the program with `args`.
   *  Relative paths start at `workingDirectory`. */
  async run(
    args: readonly string[],
    files: Record<string, Uint8Array> = {},
    workingDirectory = "/",
  ): Promise<RunResult> {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const module = await this.instantiate({
      print: (line) => stdout.push(line, "\n"),
      printErr: (line) => stderr.push(line, "\n"),
    });

    module.FS.mkdirTree(workingDirectory);
    module.FS.chdir(workingDirectory);
    for (const [path, bytes] of Object.entries(files)) {
      const slash = path.lastIndexOf("/");
      if (slash > 0) module.FS.mkdirTree(path.slice(0, slash));
      module.FS.writeFile(path, bytes);
    }

    const exitCode = module.callMain([...args]);
    return { exitCode, stdout: stdout.join(""), stderr: stderr.join(""), module };
  }
}
