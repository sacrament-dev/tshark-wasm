# tshark-wasm

Wireshark's `tshark` and `text2pcap` cross-compiled to WebAssembly, wrapped in
a Web Worker with a JSON-RPC API so that frontends can use it without linking
GPL code into their bundles.

Status: **scaffold only**. See [Roadmap](#roadmap).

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

### 4. Smoke test (M1 goal)

```
node -e '
  const f = require("./build/wireshark/run/tshark.js");
  f().then(m => m.callMain(["-v"]));
'
```

## Roadmap

- **M0** scaffold + Docker image (you are here)
- **M1** `tshark -v` runs in Node via `callMain`
- **M2** `analyze(pcap) -> {json,text}` via `callMain` and MEMFS
- **M3** Worker + JSON-RPC (`src/worker/`) + npm packaging
- **M4** FE consumes via peerDependency / runtime URL
- **M5** CI follows upstream Wireshark tags and auto-publishes
- **M6** Replace `callMain` with Embind `DissectSession` for finer granularity

Each milestone is intended to be independently shippable.

## Known gaps blocking M1

- `deps/patches/glib/` is empty. GLib doesn't build cleanly against emscripten
  without patches (thread disabling, GIO stubs, `g_get_monotonic_time` shim).
  Port from [kleisauke/wasm-vips](https://github.com/kleisauke/wasm-vips) or
  [good-tools/wiregasm](https://github.com/good-tools/wiregasm).
- `deps/patches/libgpg-error/` is empty. Needs an autoconf cache primer and a
  `syscfg/lock-obj-pub.wasm32-unknown-emscripten.h`.
- `deps/patches/wireshark/` is empty. Likely needs: host-lemon path override,
  removal of `pthread` default-on paths, CPU feature detection tweaks.
- `src/bindings/CMakeLists.txt` not yet wired into the Wireshark build; M1
  builds `tshark` executable directly without the Embind layer.

## Related

- Sibling repo `packet-visualizer-be` (Go): reference implementation kept
  around for producing fixture expectations the WASM build can be checked
  against.
- [good-tools/wiregasm](https://github.com/good-tools/wiregasm) — prior art
  for Wireshark-in-WASM; consulted for dependency set and patches.
