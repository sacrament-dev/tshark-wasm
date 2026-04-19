// Hand-typed shape of the Emscripten MODULARIZE factory.
// Narrowed to the surface we actually touch so `any` doesn't leak.

export interface TsharkMEMFS {
  writeFile(path: string, data: Uint8Array): void;
  readFile(path: string, opts?: { encoding?: "utf8" | "binary" }): Uint8Array;
  mkdirTree(path: string): void;
  unlink(path: string): void;
}

export interface TsharkModule {
  FS: TsharkMEMFS;
  callMain(args: string[]): number;
}

export interface TsharkFactoryOptions {
  print?: (line: string) => void;
  printErr?: (line: string) => void;
  locateFile?: (name: string, scriptDirectory: string) => string;
}

export type TsharkFactory = (
  opts?: TsharkFactoryOptions,
) => Promise<TsharkModule>;
