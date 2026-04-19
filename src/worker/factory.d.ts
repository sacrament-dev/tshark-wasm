// Synthetic module name; resolved at bundle time by esbuild --alias to
// build/wireshark/run/tshark.js. Declared here so tsc can typecheck the
// browser entry without the real file existing inside src/.

declare module "@tshark-wasm-factory" {
  import type { TsharkFactory } from "./tshark-types";
  const factory: TsharkFactory;
  export default factory;
}
