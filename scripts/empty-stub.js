// Empty CommonJS module. esbuild aliases Node-only `require()` calls
// (`fs`, `path`, `ws`, etc.) inside the Emscripten tshark.js to this stub
// when bundling the *browser* worker. Emscripten guards those calls behind
// ENVIRONMENT_IS_NODE so the empty object is never indexed at runtime.
module.exports = {};
