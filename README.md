# tshark-wasm

Wireshark 5.0.1's `tshark` and `text2pcap` cross-compiled to WebAssembly, wrapped in
a Web Worker with a JSON-RPC API so that frontends can use it without linking
GPL code into their bundles.

Status: the worker covers everything the Go server's `POST /analyze`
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
scripts/build-wireshark.sh # invokes emcmake on vendor/wireshark
.github/workflows/ci.yml
Makefile                   # top-level orchestration
```

## Getting started

### 1. Populate the Wireshark submodule

```
git submodule update --init --depth 1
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
make wireshark     # cross-compile tshark, text2pcap and sharkd to WASM
```

Without Docker, install the packages listed in `docker/build.Dockerfile`, the
emsdk and meson versions from `deps/versions.env`, and run the same commands.
`JOBS=3` limits the parallel jobs. To reuse compiled files between builds, set
`EM_COMPILER_WRAPPER=$(command -v ccache)`.

### 4. Build the JS/TS worker + client

```
npm install
make js
```

Produces:

- `dist/worker/index.js` — Node `worker_threads` entry (CommonJS).
- `dist/worker/browser.js` — Browser Web Worker ESM bundle (esbuild,
  `--platform=browser`, 121 KB minified). It loads the binaries from
  `../wasm/*.wasm.gz` and unpacks them. Serve them as they are, without a
  `Content-Encoding` header.
- `dist/client/index.js` — environment-neutral Promise client.
- `dist/wasm/` — `tshark`, `sharkd` and `text2pcap`, each as `.js` and `.wasm`
  for direct consumers (e.g. CLI scripts, server-side use), and as `.wasm.gz`
  for the browser worker.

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

The binaries are downloaded and compiled once per worker, each when it is first
needed. `analyze` and `hexToPcap` then run in a fresh instance every time,
because `tshark` can't be started twice in one.

#### Sessions

`analyze` dissects every frame on every call. To browse a capture, open a
session instead. It reads the capture once and dissects frames when asked:

```ts
const { session, frames } = await client.openSession(pcapBytes);
const page = await client.listFrames(session, {
  displayFilter: "dns",
  skip: 0,
  limit: 200,
}); // page.frames, page.total
const { sources, tree } = await client.getFrame(session, 1);
```

`tree` has every protocol layer in packet order, so an IP header inside another
IP header is a separate entry. `bytes` says where a field is: `source` is an
index into `sources`, where `0` is the frame itself.

A session also answers questions about the whole capture:

```ts
const { streams } = await client.getFrame(session, 1);
const { client: a, server: b, chunks } = await client.followStream(session, streams[0]);
const { conversations, protocols, expert, objects } =
  await client.getStatistics(session, "tcp"); // the display filter is optional
const { data } = await client.readObject(session, objects[0].id);
const { fields } = await client.completeField(session, "tcp.fl");
```

Sessions run on `sharkd`, Wireshark's own server for user interfaces. A worker
holds one capture at a time. Opening another one closes it.

#### Command line

`runTshark` runs `tshark` with the arguments that a user typed, in a folder
that holds only the given files. Files that it writes come back in `files`:

```ts
const { stdout, stderr, exitCode, files } = await client.runTshark(
  ["-r", "a.pcap", "-Y", "dns", "-w", "dns.pcap"],
  { "a.pcap": pcapBytes },
);
```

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
- **Parity** — every packet in `samples/packets.json` must give the same JSON and
  text as native `tshark`, and the same tree in a session. The expected output
  was recorded from a native build of the pinned Wireshark version. After changing that version,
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

Measured for Wireshark 5.0.1 on a 4-core sandbox with `JOBS=3`:

| Step | Empty ccache | Full ccache |
|---|---|---|
| `make deps` | 4m51s | 4m02s |
| `make wireshark` | 5m36s | 3m52s |

Linking `tshark.wasm` takes 40 seconds, and is never cached.

## Artifact sizes (MinSizeRel)

| Artifact | Raw | gzip -9 | brotli q6 |
|---|---|---|---|
| `tshark.wasm` | 70.1 MB | 21.1 MB | 18.2 MB |
| `text2pcap.wasm` | 1.8 MB | 743 KB | 665 KB |
| `sharkd.wasm` | 69.9 MB | 21.1 MB | 18.2 MB |
| `dist/worker/browser.js` (ESM, minified) | 121 KB | — | — |

With Wireshark 4.4.5, `tshark.wasm` was 62.5 MB, or 16.4 MB with brotli. Of the
growth, 3.1 MB (0.4 MB with brotli) is the embedded data files.

The bigger size levers, tracked for M3.3/M4, are:

- **Dissector pruning**: Wireshark registers 1000+ protocol dissectors by
  default; the majority are dead weight for common inspection flows.
- **Build deps with `-Oz`**: `-O3` is currently the implicit default for
  glib/pcre2/libgcrypt/etc.; switching to `-Oz` trades ~1-2% runtime for
  a meaningful size cut.
- **LTO** on the final Wireshark link (`-flto`).

## Speed

Node 22 on the same sandbox, `tshark -n` with a file of 10,000 small packets.
The times leave out compiling the binary and creating the instance (0.13 s).

| Output | 4.4.5 | 5.0.1 |
|---|---|---|
| one line per packet | 0.41 s | 0.41 s |
| `-V` | 2.7 s | 2.8 s |
| `-T json -x` | 11.8 s | 8.3 s |
| `-V`, only 4 packets | 0.18 s | 0.16 s |

Sessions, in a worker in Node, with files of small packets:

| Step | 10,000 packets | 50,000 packets |
|---|---|---|
| open (after `sharkd` has started, 0.4 s) | 0.12 s | 1.5 s |
| list 200 frames | 0.01 s | 0.01 s |
| first use of a display filter | 0.11 s | 0.42 s |
| dissect one frame | 1 ms | 1 ms |

A 143 MB file with 100,000 packets opens in 1.9 s.

## Releases

`.github/workflows/nightly.yml` looks for a new stable Wireshark version every
night. When there is one, it:

1. switches to that version, and checks that our patch still applies
2. builds it for WebAssembly and for the build machine, without the patch
3. compares the output of the two for `samples/packets.json`
4. publishes `tshark-wasm-<release>.tar.gz`, with `dist/` and `LICENSE`, as a
   GitHub release

The tag of a release holds the exact source it was built from. `main` stays on
its own version until you merge the tag. If a step fails, the workflow opens an
issue, and skips that version until the issue is closed.

GitHub runs the schedule only from the default branch. To publish a release
after changing this repository, start the workflow by hand:

```
gh workflow run nightly.yml                          # newest Wireshark
gh workflow run nightly.yml -f wireshark_tag=v5.0.1  # another version
```

To download the newest release:

```
gh release download --repo sacrament-dev/tshark-wasm --pattern '*.tar.gz'
```

## Roadmap

- **M0** scaffold + Docker image ✅
- **M1** `tshark -v` runs in Node via `callMain` ✅
- **M2** `analyze(pcap) -> {json,text}` via `callMain` and MEMFS ✅
- **M3.1** Node worker_threads RPC (`src/worker/` + `src/client/`) ✅
- **M3.2** Browser Worker ESM bundle + `exports` map ✅
- **M3.3** Real in-browser smoke (Playwright) ✅ (CI)
- **M4** FE consumes via runtime URL ✅
- **M4.1** serious size push (`-sENVIRONMENT=worker`, dissector pruning, LTO, dep `-Oz`)
- **M5** CI follows upstream Wireshark tags and auto-publishes ✅ (see [Releases](#releases))
- **M6** Sessions that stay open, on `sharkd` ✅

Each milestone is intended to be independently shippable.

## Build notes (M1 hard-won lessons)

- Patches live under `deps/patches/` and are adapted from
  [good-tools/wiregasm](https://github.com/good-tools/wiregasm) (GPLv2). Keep
  dep versions pinned to match the patches.
- To change the Wireshark version by hand, run
  `scripts/set-wireshark-version.sh <tag>` and then record the expected output
  again (see [Smoke test](#5-smoke-test)). `scripts/build-native.sh` builds the
  native programs for that.
- GnuPG tarball servers (`gnupg.org`) and GNOME mirrors were unreachable from
  our sandbox; `deps/Makefile` fetches libgpg-error / libgcrypt / glib from
  the GitHub mirrors instead, and libxml2 too.
- `libgcrypt` probes for `gpg-error-config`; we install a symlink to the
  newer `gpgrt-config` binary.
- `glib` needs `subprojects/gvdb` vendored (the release tarball leaves it as
  an unpopulated submodule pointer). We fetch it from `GNOME/gvdb` on GitHub.
- GLib's `.pc` files ask for `-pthread`, and Wireshark's `FindGLIB2.cmake`
  passes that on to the static link. `deps/Makefile` removes it, because the
  programs are single-threaded.
- Wireshark's build needs the `lemon` parser generator on the host. We compile
  `tools/lemon/lemon.c` before configuring and pass it as `LEMON_EXECUTABLE`.
- Wireshark 5 compiles its C code with `-fexceptions`. Our patch turns that
  off: the link fails with it (`undefined symbol: __resumeException`), and
  nothing here throws.
- Wireshark reads data files at run time: RADIUS and Diameter dictionaries,
  DTDs, well-known MAC addresses and so on. `scripts/emscripten/embed-data.cmake`
  puts them into `tshark.wasm` and `sharkd.wasm` as `/wireshark`. Without them,
  5.0 also prints a message about a missing JSON dictionary on every run.
- `sharkd` normally reads requests from standard input in a loop, which would
  block the worker. Our patch splits off `sharkd_wasm_request()`, and `main()`
  returns to JavaScript once everything is set up.
- `STACK_SIZE` is 8 MB, which is what Wireshark is tested with. With less,
  5.0 prints a warning on every run.
- `scripts/emscripten/library_tzset.js` replaces Emscripten's time zone names,
  so that arrival times show "JST" or "+0900" like a native tshark. Emscripten
  6 would print "UTC+0900".
- Final link needs `-s EMULATE_FUNCTION_POINTER_CASTS=1` to tolerate
  dissector registration function pointer type mismatches (without it, 5.0.1
  still stops with "function signature mismatch"), and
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
