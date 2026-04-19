# Worker (JSON-RPC server side)

Runs inside a Web Worker and serves `src/rpc_schema.ts` requests by calling
into the WASM module (`tshark.js` + `tshark.wasm`).

Scaffold only — implementation lands in M3. Expected files:

- `worker.ts` — `self.onmessage` dispatcher, calls into bindings.
- `analyze.ts` — `analyze(pcap, opts)` implementation using `callMain` in M2,
  then migrated to Embind `DissectSession` in M6.
- `fs.ts` — thin helpers for writing pcap bytes to MEMFS.

The worker entry will be built by esbuild to `dist/worker.js` as an ES module
so the FE can instantiate it with `new Worker(url, { type: 'module' })`.
