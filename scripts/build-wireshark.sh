#!/usr/bin/env bash
# Cross-compile Wireshark to WebAssembly (tshark + text2pcap only).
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

if [[ ! -d "$WIRESHARK_DIR/.git" && ! -f "$WIRESHARK_DIR/CMakeLists.txt" ]]; then
  echo "error: vendor/wireshark is not populated." >&2
  echo "       add it as a submodule pinned to $WIRESHARK_TAG:" >&2
  echo "         git submodule add https://github.com/wireshark/wireshark vendor/wireshark" >&2
  echo "         git -C vendor/wireshark checkout $WIRESHARK_TAG" >&2
  exit 1
fi

# Apply Wireshark-side patches if any.
if compgen -G "$ROOT/deps/patches/wireshark/*.patch" > /dev/null; then
  echo "==> applying wireshark patches"
  for p in "$ROOT/deps/patches/wireshark/"*.patch; do
    git -C "$WIRESHARK_DIR" apply --check "$p" 2>/dev/null \
      && git -C "$WIRESHARK_DIR" apply "$p" \
      || echo "   skip (already applied?): $p"
  done
fi

mkdir -p "$WIRESHARK_BUILD"

export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig"

echo "==> configuring wireshark $WIRESHARK_TAG for wasm32"
emcmake cmake -S "$WIRESHARK_DIR" -B "$WIRESHARK_BUILD" -G Ninja \
  -DCMAKE_BUILD_TYPE=MinSizeRel \
  -DCMAKE_INSTALL_PREFIX="$PREFIX" \
  -DCMAKE_FIND_ROOT_PATH="$PREFIX" \
  -DCMAKE_PREFIX_PATH="$PREFIX" \
  -DBUILD_wireshark=OFF \
  -DBUILD_tshark=ON \
  -DBUILD_text2pcap=ON \
  -DBUILD_dumpcap=OFF \
  -DBUILD_editcap=OFF \
  -DBUILD_mergecap=OFF \
  -DBUILD_capinfos=OFF \
  -DBUILD_reordercap=OFF \
  -DBUILD_randpkt=OFF \
  -DBUILD_androiddump=OFF \
  -DBUILD_sharkd=OFF \
  -DBUILD_rawshark=OFF \
  -DBUILD_dftest=OFF \
  -DBUILD_fuzzshark=OFF \
  -DENABLE_LUA=OFF \
  -DENABLE_KERBEROS=OFF \
  -DENABLE_SMI=OFF \
  -DENABLE_GNUTLS=OFF \
  -DENABLE_NETTLE=OFF \
  -DENABLE_BROTLI=OFF \
  -DENABLE_LZ4=OFF \
  -DENABLE_SNAPPY=OFF \
  -DENABLE_ZSTD=OFF \
  -DENABLE_NGHTTP2=OFF \
  -DENABLE_NGHTTP3=OFF \
  -DENABLE_PLUGINS=OFF \
  -DENABLE_APPLICATION_BUNDLE=OFF \
  -DENABLE_MINIZIP=OFF \
  -DENABLE_ZLIB=ON \
  -DUSE_STATIC=ON

echo "==> building tshark + text2pcap"
emmake cmake --build "$WIRESHARK_BUILD" --target tshark text2pcap -j "${JOBS:-$(nproc 2>/dev/null || echo 4)}"

echo "==> artifacts:"
find "$WIRESHARK_BUILD/run" -maxdepth 1 -type f \( -name '*.js' -o -name '*.wasm' \) -print
