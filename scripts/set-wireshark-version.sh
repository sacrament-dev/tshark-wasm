#!/usr/bin/env bash
# Pin another Wireshark version, and check that our patch still applies.
#
#   scripts/set-wireshark-version.sh v5.0.1
#
# The versions of the libraries stay as they are.

set -euo pipefail

TAG="${1:?usage: set-wireshark-version.sh <tag>}"
if [[ ! "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "error: $TAG is not a Wireshark release tag" >&2
  exit 1
fi

cd "$(dirname "$0")/.."

git -C vendor/wireshark fetch --depth 1 origin "refs/tags/$TAG:refs/tags/$TAG"
git -C vendor/wireshark checkout --quiet --detach "$TAG"
git -C vendor/wireshark apply --check "$PWD/deps/patches/wireshark-emscripten.patch"

sed -i \
  -e "s/^WIRESHARK_TAG=.*/WIRESHARK_TAG=$TAG/" \
  -e "s/^WIRESHARK_VERSION=.*/WIRESHARK_VERSION=${TAG#v}/" \
  deps/versions.env
