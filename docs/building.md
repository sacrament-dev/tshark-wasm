# Building and internals

## What is in `dist/`

- `worker/browser.js`: the Web Worker, one file made with esbuild. It loads
  `../wasm/*.wasm.gz`.
- `worker/index.js`: the worker for Node's `worker_threads`.
- `client/index.js`: the client, for both.
- `wasm/`: `tshark`, `sharkd` and `text2pcap`, each as `.js` and `.wasm` for
  Node.js, and as `.wasm.gz` for the browser.

## Layout of the repository

```
docker/build.Dockerfile    # emsdk and the tools of the build machine
deps/                      # library versions, patches and build recipes
vendor/wireshark/          # git submodule at WIRESHARK_TAG in deps/versions.env
scripts/                   # build steps and checks
src/rpc_schema.ts          # the messages between a page and the worker
src/worker/                # the worker, see its README
src/client/                # functions that send the messages
```

`JOBS=3` limits the parallel jobs. To reuse compiled files between builds, set
`EM_COMPILER_WRAPPER=$(command -v ccache)`.

## Build timing

Measured for Wireshark 5.0.1 on a 4-core sandbox with `JOBS=3`:

| Step             | Empty ccache | Full ccache |
| ---------------- | ------------ | ----------- |
| `make deps`      | 4m51s        | 4m02s       |
| `make wireshark` | 5m36s        | 3m52s       |

Linking `tshark.wasm` takes 40 seconds, and is never cached.

## Artifact sizes (MinSizeRel)

| Artifact                                 | Raw     | gzip -9 | brotli q6 |
| ---------------------------------------- | ------- | ------- | --------- |
| `tshark.wasm`                            | 70.7 MB | 21.4 MB | 18.5 MB   |
| `text2pcap.wasm`                         | 1.8 MB  | 743 KB  | 665 KB    |
| `sharkd.wasm`                            | 70.6 MB | 21.3 MB | 18.4 MB   |
| `dist/worker/browser.js` (ESM, minified) | 196 KB  | —       | —         |

With Wireshark 4.4.5, `tshark.wasm` was 62.5 MB, or 16.4 MB with brotli. Of the
growth, 3.1 MB (0.4 MB with brotli) is the embedded data files.

Lua is 0.6 MB of each program, or 0.25 MB with gzip.

Ways to make the files smaller that nobody has tried yet: leave out dissectors,
build the libraries with `-Oz`, and use `-flto` for the final link.

## Speed

Node 22 on the same sandbox, `tshark -n` with a file of 10,000 small packets.
The times leave out compiling the binary and creating the instance (0.13 s).

| Output               | 4.4.5  | 5.0.1  |
| -------------------- | ------ | ------ |
| one line per packet  | 0.41 s | 0.41 s |
| `-V`                 | 2.7 s  | 2.8 s  |
| `-T json -x`         | 11.8 s | 8.3 s  |
| `-V`, only 4 packets | 0.18 s | 0.16 s |

Sessions, in a worker in Node, with files of small packets:

| Step                                     | 10,000 packets | 50,000 packets |
| ---------------------------------------- | -------------- | -------------- |
| open (after `sharkd` has started, 0.4 s) | 0.12 s         | 1.5 s          |
| list 200 frames                          | 0.01 s         | 0.01 s         |
| first use of a display filter            | 0.11 s         | 0.42 s         |
| dissect one frame                        | 1 ms           | 1 ms           |

With a dissector in Lua for every packet (`samples/lua/tank.lua`), 10,000
packets open in 0.4 s instead of 0.2 s.

A 143 MB file with 100,000 packets opens in 1.9 s.

## Notes

- Patches live under `deps/patches/` and are adapted from
  [good-tools/wiregasm](https://github.com/good-tools/wiregasm) (GPLv2). Keep
  dep versions pinned to match the patches.
- To change the Wireshark version by hand, run
  `scripts/set-wireshark-version.sh <tag>` and then record the expected output
  again (see [Checks](../README.md#checks)). `scripts/build-native.sh` builds the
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
- Lua comes from its GitHub repository, which has the same source files as the
  releases on lua.org. The version is the one in Wireshark's own packages for
  Windows and macOS. Its errors use `longjmp`, like Wireshark's exceptions.
- What a Lua script can reach is limited in three places. Lua is built without
  `io.popen` and shared libraries, and with an `os.execute` that always fails
  (`deps/Makefile`). `scripts/emscripten/library_no_network.js` makes
  `socket()` fail, because Emscripten would open a WebSocket. And the file
  system is Emscripten's, in memory.
- `sharkd_wasm_request()` returns the response instead of printing it, because
  a Lua script can print something in the middle of it.
- Everything runs as user 0 in WebAssembly, and Wireshark doesn't load the
  scripts of root. Our patch makes `started_with_special_privs()` say no.
- Final link needs `-s EMULATE_FUNCTION_POINTER_CASTS=1` to tolerate
  dissector registration function pointer type mismatches (without it, 5.0.1
  still stops with "function signature mismatch"), and
  `-s ALLOW_TABLE_GROWTH=1`, plus initial memory raised to 128 MiB.
