# tshark-wasm

Wireshark's `tshark` and `text2pcap` cross-compiled to WebAssembly, wrapped in
a Web Worker with a JSON-RPC API so that frontends can use it without linking
GPL code into their bundles.

Status: **M3.2 green** — both the Node `worker_threads` entry and a browser
`Web Worker` ESM bundle ship from one source tree, sharing a single dispatcher
core. Real in-browser smoke (Playwright) is the next follow-up. See
[Roadmap](#roadmap).

License: **GPLv2-or-later** (same as Wireshark). See [LICENSE](./LICENSE).

## Why this exists

Wireshark is GPLv2. Linking it into a frontend bundle would propagate that
license to the frontend. This repo keeps the GPL code behind a Worker
boundary so the FE can communicate over `postMessage` JSON-RPC and remain a
separate program (arm's-length aggregation).

Disciplines that make that posture hold:

1. The FE never imports WASM/worker source — only a type-only package (or
   inline types) and a runtime URL.
2. The FE bundle output contains no Wireshark-derived bytes. CI greps for
   `tshark|wireshark` in `dist/` and fails if they appear.
3. Communication is structured-clone postMessage only. No SharedArrayBuffer,
   no function references, no Comlink proxies.

This is not legal advice. Consult a lawyer before commercial use.

## Layout

```
docker/build.Dockerfile    # emsdk + host toolchain
deps/
  versions.env             # pinned dep versions
  Makefile                 # cross-build recipes
  cross/emscripten.ini     # meson cross file
  patches/                 # upstream patches we carry
vendor/wireshark/          # git submodule, pinned to versions.env:WIRESHARK_TAG
src/
  rpc_schema.ts            # JSON-RPC contract (FE <-> Worker boundary)
  worker/                  # Worker runtime (TS, lands in M3)
  bindings/                # Embind C++ (lands in M6)
scripts/build-wireshark.sh # invokes emcmake on vendor/wireshark
.github/workflows/build.yml
Makefile                   # top-level orchestration
```

## Getting started

### 1. Populate the Wireshark submodule

```
git submodule add https://github.com/wireshark/wireshark vendor/wireshark
git -C vendor/wireshark checkout "$(grep ^WIRESHARK_TAG deps/versions.env | cut -d= -f2)"
```

### 2. Build the container image

```
make docker-image
```

### 3. Drop into a build shell

```
make shell
# inside the container:
make deps          # cross-compile glib, pcre2, c-ares, libgcrypt, ...
make wireshark     # cross-compile tshark + text2pcap to WASM
```

### 4. Build the JS/TS worker + client

```
npm install
make js
```

Produces:

- `dist/worker/index.js` — Node `worker_threads` entry (CommonJS).
- `dist/worker/browser.js` — Browser Web Worker ESM bundle (esbuild,
  `--platform=browser`, ~74 KB minified). The `tshark.wasm` sibling is
  copied next to it so `new URL('./tshark.wasm', import.meta.url)` resolves.
- `dist/client/index.js` — environment-neutral Promise client.
- `dist/wasm/` — raw `tshark.{js,wasm}` and `text2pcap.{js,wasm}` for direct
  consumers (e.g. CLI scripts, server-side use).

Browser usage looks like:

```ts
import { createClient } from "@sacrament/tshark-wasm";

const worker = new Worker(
  new URL("@sacrament/tshark-wasm/worker", import.meta.url),
  { type: "module" },
);
const client = createClient(worker);
const { summary } = await client.analyze(pcapBytes);
```

### 5. Smoke test

```
make smoke
```

Runs three gates:

- **M1** — `tshark -v` emits the version banner.
- **M2** — `samples/dhcp.pcap` is mounted into MEMFS and dissected to JSON
  with `tshark -r /data/in.pcap -T json`; the result parses to 4 DHCP frames.
- **M3.1** — the compiled worker is spawned via `node:worker_threads`, the
  client talks to it over JSON-RPC, and both `init` and `analyze` round-trip
  correctly. Fresh-module-per-call and NotImplemented error paths are asserted.

You can also drive the analyzer directly:

```
node scripts/analyze.js [path/to/file.pcap]
```

The `analyze(pcapBytes)` helper in `scripts/analyze.js` is the forerunner of
the Worker RPC method `analyze()` that landed in M3.1.

## Build timing

Reference numbers from a clean/warm rehearsal on a 2-core sandbox and from
GitHub Actions (`ubuntu-22.04`):

| Scenario | Wall time | Notes |
|---|---|---|
| Local clean (cold ccache) | 38m36s | populates ccache (~100 MB, 3395 entries) |
| Local warm (hot ccache) | 6m59s | 95.62% ccache direct-hit rate |
| CI first run (cold caches) | 28m38s | deps + ccache populated |
| CI second run (warm deps, cold ccache) | 23m03s | deps-cache hit only |

Third-and-subsequent CI runs should match the local warm number (~7 min)
once the ccache layer is restored from a prior green build.

## Artifact sizes (MinSizeRel)

| Artifact | Raw | gzip -9 | brotli q6 |
|---|---|---|---|
| `tshark.wasm` | 62.5 MB | 18.8 MB | 16.4 MB |
| `text2pcap.wasm` | 1.0 MB | 449 KB | — |

Further reductions are tracked toward M3/M4 (wasm-opt `-Oz`, dropping
rarely-used dissectors, swapping `-O3` deps for `-Oz`).

## Roadmap

- **M0** scaffold + Docker image ✅
- **M1** `tshark -v` runs in Node via `callMain` ✅
- **M2** `analyze(pcap) -> {json,text}` via `callMain` and MEMFS ✅
- **M3.1** Node worker_threads RPC (`src/worker/` + `src/client/`) ✅
- **M3.2** Browser Worker ESM bundle + `exports` map ✅
- **M3.3** Real in-browser smoke (Playwright) and bundle-size budget
- **M4** FE consumes via peerDependency / runtime URL
- **M5** CI follows upstream Wireshark tags and auto-publishes
- **M6** Replace `callMain` with Embind `DissectSession` for finer granularity

Each milestone is intended to be independently shippable.

## Build notes (M1 hard-won lessons)

- Patches live under `deps/patches/` and are adapted from
  [good-tools/wiregasm](https://github.com/good-tools/wiregasm) (GPLv2). Keep
  dep versions pinned to match the patches.
- GnuPG tarball servers (`gnupg.org`) and GNOME mirrors were unreachable from
  our sandbox; `deps/Makefile` fetches libgpg-error / libgcrypt / glib from
  the GitHub release mirrors instead.
- `libgcrypt` probes for `gpg-error-config`; we install a symlink to the
  newer `gpgrt-config` binary.
- `glib` needs `subprojects/gvdb` vendored (the release tarball leaves it as
  an unpopulated submodule pointer). We fetch it from `GNOME/gvdb` on GitHub.
- Wireshark's `FindGLIB2.cmake` appends a bare `-pthread` to the static link
  line which is rejected by emscripten unless atomics/bulk-memory is on.
  `scripts/build-wireshark.sh` strips it idempotently.
- The wiregasm Wireshark patch replaces the bundled `UseLemon` module with a
  `FindLEMON` lookup. We compile `tools/lemon/lemon.c` for the host before
  configuring.
- Final link needs `-s EMULATE_FUNCTION_POINTER_CASTS=1` to tolerate
  dissector registration function pointer type mismatches, and
  `-s ALLOW_TABLE_GROWTH=1`, plus initial memory raised to 128 MiB.

## Related

- Sibling repo `packet-visualizer-be` (Go): reference implementation kept
  around for producing fixture expectations the WASM build can be checked
  against.
- [good-tools/wiregasm](https://github.com/good-tools/wiregasm) — prior art
  for Wireshark-in-WASM; consulted for dependency set and patches.
