#!/usr/bin/env bash
# Cross-compile Wireshark to WebAssembly (tshark, text2pcap and sharkd).
#
# Run from repo root after `make deps` has populated $PREFIX.
#
# M1 goal: produce build/wireshark/run/tshark.{js,wasm} that responds to
#   node -e "require('./build/wireshark/run/tshark.js')().then(m => m.callMain(['-v']))"
# with a version banner.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/deps/versions.env"

BUILD="$ROOT/build"
PREFIX="$BUILD/prefix"
WIRESHARK_DIR="$ROOT/vendor/wireshark"
WIRESHARK_BUILD="$BUILD/wireshark"
mkdir -p "$WIRESHARK_BUILD" "$PREFIX/bin"

if [[ ! -f "$WIRESHARK_DIR/CMakeLists.txt" ]]; then
  echo "error: vendor/wireshark is not populated." >&2
  exit 1
fi

# Apply the Wiregasm-derived Wireshark patch. Idempotent: if the patch is
# already applied (so its reverse would cleanly re-apply), skip it. This lets
# `make clean && make wireshark` work without resetting the submodule.
WIRESHARK_PATCH="$ROOT/deps/patches/wireshark-emscripten.patch"
if git -C "$WIRESHARK_DIR" apply --reverse --check --quiet "$WIRESHARK_PATCH" 2>/dev/null; then
  echo "==> wireshark patch already applied, skipping"
elif git -C "$WIRESHARK_DIR" apply --check --quiet "$WIRESHARK_PATCH" 2>/dev/null; then
  echo "==> applying wireshark patch"
  git -C "$WIRESHARK_DIR" apply "$WIRESHARK_PATCH"
else
  echo "error: wireshark patch does not apply cleanly" >&2
  exit 1
fi

# Wireshark ships lemon source but needs a host-compiled binary. Build once.
if [[ ! -x "$PREFIX/bin/lemon" ]]; then
  echo "==> building host lemon"
  cc "$WIRESHARK_DIR/tools/lemon/lemon.c" -o "$PREFIX/bin/lemon"
fi

export PATH="$PREFIX/bin:$PATH"
export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig"

# Emscripten link-time flags for the final tshark/text2pcap executables.
# 128 MB is comfortably above the ~49 MB initial memory requested by the
# fully-linked image; grow up to 2 GB at runtime, for large captures. MODULARIZE wraps the
# generated JS in a factory function so `require(...)()` resolves to the
# instantiated module (needed by the smoke test).
# Wireshark registers dissectors through function pointer tables whose
# signatures don't all match at the wasm level. EMULATE_FUNCTION_POINTER_CASTS
# routes indirect calls through JS trampolines that ignore the mismatch.
# ALLOW_TABLE_GROWTH lets register_all_*() grow the indirect call table.
# STACK_SIZE is the 8 MB that Wireshark is tested with. It prints a warning on
# every run if there is less, and Emscripten's default is 64 KB.
# library_tzset.js makes tshark print a usable time zone name.
# library_no_network.js takes the network away from Lua scripts.
# embed-data.cmake adds the data files to tshark and sharkd.
EXE_LINKER_FLAGS="-s STACK_SIZE=8388608 -s INITIAL_MEMORY=134217728 -s MAXIMUM_MEMORY=2147483648 -s ALLOW_MEMORY_GROWTH=1 -s ALLOW_TABLE_GROWTH=1 -s EMULATE_FUNCTION_POINTER_CASTS=1 -s MODULARIZE=1 -s EXPORT_NAME=createTshark -s EXPORTED_RUNTIME_METHODS=callMain,FS,ccall,cwrap -s INVOKE_RUN=0 -s EXIT_RUNTIME=0 -s ENVIRONMENT=web,worker,node --js-library $ROOT/scripts/emscripten/library_tzset.js --js-library $ROOT/scripts/emscripten/library_no_network.js"

# FindLua.cmake doesn't find Emscripten's math library, and then says that there
# is no Lua. LUA_MATH_LIBRARY names it.
echo "==> configuring wireshark $WIRESHARK_VERSION for wasm32"
emcmake cmake -S "$WIRESHARK_DIR" -B "$WIRESHARK_BUILD" -G Ninja \
  -DCMAKE_BUILD_TYPE=MinSizeRel \
  -DCMAKE_INSTALL_PREFIX="$PREFIX" \
  -DCMAKE_FIND_ROOT_PATH="$PREFIX" \
  -DCMAKE_PREFIX_PATH="$PREFIX" \
  -DCMAKE_EXE_LINKER_FLAGS="$EXE_LINKER_FLAGS" \
  -DCMAKE_PROJECT_wireshark_INCLUDE="$ROOT/scripts/emscripten/embed-data.cmake" \
  -DBUILD_SHARED_LIBS=OFF \
  -DLEMON_EXECUTABLE="$PREFIX/bin/lemon" \
  -DBUILD_wireshark=OFF \
  -DBUILD_stratoshark=OFF \
  -DBUILD_tshark=ON \
  -DBUILD_text2pcap=ON \
  -DBUILD_dumpcap=OFF \
  -DBUILD_editcap=OFF \
  -DBUILD_mergecap=OFF \
  -DBUILD_capinfos=OFF \
  -DBUILD_captype=OFF \
  -DBUILD_reordercap=OFF \
  -DBUILD_randpkt=OFF \
  -DBUILD_androiddump=OFF \
  -DBUILD_sshdump=OFF \
  -DBUILD_ciscodump=OFF \
  -DBUILD_dpauxmon=OFF \
  -DBUILD_randpktdump=OFF \
  -DBUILD_wifidump=OFF \
  -DBUILD_etwdump=OFF \
  -DBUILD_sdjournal=OFF \
  -DBUILD_udpdump=OFF \
  -DBUILD_sharkd=ON \
  -DBUILD_rawshark=OFF \
  -DBUILD_dftest=OFF \
  -DBUILD_mmdbresolve=OFF \
  -DBUILD_fuzzshark=OFF \
  -DENABLE_LUA=ON \
  -DLUA_MATH_LIBRARY=m \
  -DENABLE_KERBEROS=OFF \
  -DENABLE_SMI=OFF \
  -DENABLE_GNUTLS=OFF \
  -DENABLE_NETTLE=OFF \
  -DENABLE_BROTLI=OFF \
  -DENABLE_LZ4=OFF \
  -DENABLE_SNAPPY=OFF \
  -DENABLE_ZSTD=OFF \
  -DENABLE_NGHTTP2=ON \
  -DENABLE_NGHTTP3=OFF \
  -DENABLE_PLUGINS=OFF \
  -DENABLE_APPLICATION_BUNDLE=OFF \
  -DENABLE_MINIZIP=OFF \
  -DENABLE_MINIZIPNG=OFF \
  -DENABLE_ZLIB=ON \
  -DENABLE_ZLIBNG=OFF \
  -DENABLE_XXHASH=OFF \
  -DENABLE_CAP=OFF \
  -DUSE_STATIC=ON

echo "==> building tshark, text2pcap and sharkd"
JOBS="${JOBS:-$(nproc 2>/dev/null || echo 4)}"
cmake --build "$WIRESHARK_BUILD" --target tshark text2pcap sharkd -j "$JOBS"

echo "==> artifacts:"
find "$WIRESHARK_BUILD/run" -maxdepth 1 -type f \( -name '*.js' -o -name '*.wasm' \) -print 2>/dev/null || \
  find "$WIRESHARK_BUILD" -maxdepth 3 -type f \( -name 'tshark*' -o -name 'text2pcap*' \) -print
