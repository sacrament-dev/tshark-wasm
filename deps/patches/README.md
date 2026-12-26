# Patches

Changes that the dependencies need to build and run with Emscripten. Most are
from [good-tools/wiregasm](https://github.com/good-tools/wiregasm) (GPLv2),
which keeps one patch per changed file; here they are joined into one patch per
package. The start of each patch says what it does and where it's from. The
dependency versions in `../versions.env` are pinned to match the patches;
don't bump one without updating the other.

| File | Target | Source |
| --- | --- | --- |
| `glib-2.88.3-emscripten.patch` | GLib 2.88.3 | wiregasm `patches/glib/` and `overlay/glib/`, ported there from [wasm-vips](https://github.com/kleisauke/wasm-vips) |
| `libgcrypt-1.12.4-emscripten.patch` | libgcrypt 1.12.4 | wiregasm `patches/gcrypt/` |
| `wireshark-5.0.1-emscripten.patch` | Wireshark 5.0.1 | five of the patches in wiregasm `patches/wireshark/` (written for 5.0.0), plus our own changes for lemon, `-fexceptions` and sharkd |

libffi, libgpg-error, PCRE2, c-ares, nghttp2, libxml2 and zlib need no patches,
only the configure options in `../Makefile`.

To change the Wireshark patch, edit `vendor/wireshark` after a build has
patched it, and write the output of `git -C vendor/wireshark diff` back below
the text at the start of the patch.

Keep patches minimal and upstream-able where possible.
