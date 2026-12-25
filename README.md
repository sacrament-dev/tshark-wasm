# tshark-wasm

Wireshark's `tshark` and `text2pcap` cross-compiled to WebAssembly, wrapped in
a Web Worker with a JSON-RPC API so that frontends can use it without linking
GPL code into their bundles.

Status: **M4** — the worker covers everything the Go server's `POST /analyze`
does (`hexToPcap`, then `analyze` with JSON and text output), and
`packet-visualizer-fe` runs on it without a server. See [Roadmap](#roadmap).

License: **GPL-2.0-or-later** (same as Wireshark). See [License](#license).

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

### Where the boundary sits today (M3.2)

Everything shipped by this package is GPLv2 — including the Promise
`createClient` in `src/client/`, because it lives in the same source tree
as Wireshark-derived code. FE consumers who want a non-GPL bundle therefore
must:

- Import **types only** from this package (e.g. from `./schema`) — TypeScript
  erases them at build time, so no JS bytes from here enter the bundle.
- Point at the worker via a **runtime URL** (`new Worker(url, { type: 'module' })`),
  not via a bundler `import`. The worker file is served as a static asset
  and loaded at runtime in an isolated JS execution context.
- Hand-roll the three-line `postMessage` correlator (or copy it in under
  their own license terms) instead of importing `createClient` from `.`.

`packet-visualizer-fe` has its own small client, imports nothing from this
package, and loads the worker from a URL. What its bundle says about tshark is
that URL and the client's own names, so a plain grep for `tshark` matches.

`createClient` is pure RPC glue — no Wireshark code, no dissector logic — and
it's a candidate for relocation into a separate `@sacrament/tshark-rpc-client`
package under a permissive license. Until that split lands, treat the `.`
export as GPLv2 and consume it only from GPL-compatible code paths.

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
.github/workflows/ci.yml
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

To get what the Go server returns for a hex string:

```ts
const { pcap } = await client.hexToPcap("08 00 27 b3 ...");
const { json } = await client.analyze(pcap, {
  output: ["json"],
  rawFields: true, // the *_raw byte offsets, tshark's -x
  resolveNames: true,
});
const { text } = await client.analyze(pcap, {
  output: ["text"],
  preferences: { "tcp.check_checksum": "TRUE" },
  resolveNames: true,
});
```

The binaries are downloaded and compiled once per worker. Every call then
runs in a fresh instance, because `tshark` can't be started twice in one.

### 5. Smoke test

```
make smoke
```

Runs these gates:

- **M1** — `tshark -v` emits the version banner.
- **M2** — `samples/dhcp.pcap` is mounted into MEMFS and dissected to JSON
  with `tshark -r /data/in.pcap -T json`; the result parses to 4 DHCP frames.
- **M3.1** — the compiled worker is spawned via `node:worker_threads`, the
  client talks to it over JSON-RPC, and both `init` and `analyze` round-trip
  correctly. Fresh-module-per-call and NotImplemented error paths are asserted.
- **M4** — every packet in `samples/packets.json` must give the same JSON and
  text as the Go server's commands. The expected output was recorded from a
  native build of the pinned Wireshark version. After changing that version,
  record it again with `node scripts/smoke-parity.js --record`, which needs
  the matching `text2pcap` and `tshark` on `PATH`.

### Browser smoke (`make smoke-browser`, CI only by default)

```
make smoke-browser
```

Serves `dist/` + `samples/` from a local HTTP server, launches Chromium via
Playwright, and drives `new Worker(url, { type: 'module' })` through the same
RPC contract the Node smoke uses. Requires a one-time `npx playwright install
chromium` (Playwright's download CDN is blocked from some sandboxes — skip
locally if that applies and rely on the CI gate).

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
| `dist/worker/browser.js` (ESM, minified) | 74 KB | — | — |

Post-link `wasm-opt -Oz --all-features` shaves tshark.wasm by ~4% (→ 59.9 MB
raw, 16.2 MB brotli). Emscripten already runs wasm-opt at `-Os` under
`CMAKE_BUILD_TYPE=MinSizeRel`, so the additional win is small and we defer
wiring it into the build until a larger size push lands.

The bigger size levers, tracked for M3.3/M4, are:

- **Dissector pruning**: Wireshark registers 1000+ protocol dissectors by
  default; the majority are dead weight for common inspection flows.
- **Build deps with `-Oz`**: `-O3` is currently the implicit default for
  glib/pcre2/libgcrypt/etc.; switching to `-Oz` trades ~1-2% runtime for
  a meaningful size cut.
- **LTO** on the final Wireshark link (`-flto`).

## Roadmap

- **M0** scaffold + Docker image ✅
- **M1** `tshark -v` runs in Node via `callMain` ✅
- **M2** `analyze(pcap) -> {json,text}` via `callMain` and MEMFS ✅
- **M3.1** Node worker_threads RPC (`src/worker/` + `src/client/`) ✅
- **M3.2** Browser Worker ESM bundle + `exports` map ✅
- **M3.3** Real in-browser smoke (Playwright) ✅ (CI)
- **M4** FE consumes via runtime URL ✅
- **M4.1** serious size push (`-sENVIRONMENT=worker`, dissector pruning, LTO, dep `-Oz`)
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
- `scripts/emscripten/library_tzset.js` replaces Emscripten's time zone names,
  which came out cut to six characters ("Japan " for JST) in arrival times.
- Final link needs `-s EMULATE_FUNCTION_POINTER_CASTS=1` to tolerate
  dissector registration function pointer type mismatches, and
  `-s ALLOW_TABLE_GROWTH=1`, plus initial memory raised to 128 MiB.

## Related

- `packet-visualizer-fe`: the web UI that uses this package.
- `packet-visualizer-be`: the Go server this package replaces. This repository
  was split out of its `tshark-wasm/` directory, with the history.
- [good-tools/wiregasm](https://github.com/good-tools/wiregasm) — prior art
  for Wireshark-in-WASM; consulted for dependency set and patches.

## License

This repository is licensed under the GNU General Public License, version 2 or
(at your option) any later version, like Wireshark itself.
[LICENSE](./LICENSE) has the full text.

Whoever serves the built `.wasm` files to others distributes Wireshark, and has
to offer the source that goes with them: this repository at the commit they
were built from, the Wireshark tag in `vendor/wireshark`, and the libraries
listed in `deps/versions.env`. The libraries have licenses of their own.
