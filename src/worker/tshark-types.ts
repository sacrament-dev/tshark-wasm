// Hand-typed shape of the Emscripten MODULARIZE factory.
// Narrowed to the surface we actually touch so `any` doesn't leak.

export interface TsharkMEMFS {
  writeFile(path: string, data: Uint8Array): void;
  // Emscripten's FS.readFile returns a string under the utf8 encoding and a
  // Uint8Array otherwise. Mirror that with overloads so callers don't have
  // to cast.
  readFile(path: string, opts: { encoding: "utf8" }): string;
  readFile(path: string, opts?: { encoding?: "binary" }): Uint8Array;
  mkdirTree(path: string): void;
  readdir(path: string): string[];
  chdir(path: string): void;
  unlink(path: string): void;
}

export interface TsharkModule {
  FS: TsharkMEMFS;
  callMain(args: string[]): number;
  ccall(
    name: string,
    returnType: "string",
    argTypes: readonly "string"[],
    args: readonly string[],
  ): string;
}

export interface TsharkFactoryOptions {
  print?: (line: string) => void;
  printErr?: (line: string) => void;
  /** Returns the next byte, or null at the end. */
  stdin?: () => number | null;
  locateFile?: (name: string, scriptDirectory: string) => string;
  /** Emscripten hook that replaces its own fetch + compile step. */
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    onSuccess: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
  ) => object;
}

export type TsharkFactory = (
  opts?: TsharkFactoryOptions,
) => Promise<TsharkModule>;
