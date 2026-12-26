#!/usr/bin/env bash
# Build tshark and text2pcap for this machine, from the same Wireshark version
# but without our patch. The parity test compares the WebAssembly build
# with them.
#
# The programs end up in build/native/run/, with the data files that they read,
# such as the RADIUS dictionaries.

set -euo pipefail

cd "$(dirname "$0")/.."
SOURCE="$PWD/build/native-src"
BUILD="$PWD/build/native"

mkdir -p build
if [[ ! -e "$SOURCE" ]]; then
  git -C vendor/wireshark worktree prune
  git -C vendor/wireshark worktree add --detach "$SOURCE" HEAD
fi

# The features that the WebAssembly build doesn't have are off.
cmake -S "$SOURCE" -B "$BUILD" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DENABLE_CCACHE=ON \
  -DBUILD_wireshark=OFF \
  -DBUILD_stratoshark=OFF \
  -DENABLE_BROTLI=OFF \
  -DENABLE_GNUTLS=OFF \
  -DENABLE_KERBEROS=OFF \
  -DENABLE_LUA=OFF \
  -DENABLE_PCAP=OFF \
  -DENABLE_PLUGINS=OFF
cmake --build "$BUILD" --parallel "${JOBS:-$(nproc)}" --target tshark text2pcap copy_data_files
