#!/usr/bin/env bash
# Print the tag of the newest stable Wireshark release, such as v5.0.1.
#
# Release candidates have a suffix (v5.0.2rc0), and odd minor versions (v4.7.4)
# are development releases.

set -euo pipefail

git ls-remote --tags --refs https://github.com/wireshark/wireshark 'v*' |
  sed 's|.*refs/tags/||' |
  grep -E '^v[0-9]+\.[0-9]*[02468]\.[0-9]+$' |
  sort -V |
  tail -n 1
