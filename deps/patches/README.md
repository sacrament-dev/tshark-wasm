# Patches

Upstream patches required to build dependencies with Emscripten. Adapted from
[good-tools/wiregasm](https://github.com/good-tools/wiregasm) (GPLv2). The
dependency versions in `../versions.env` are pinned to match the patches;
don't bump one without updating the other.

| File | Target | Source |
| --- | --- | --- |
| `libffi-3.4.4-emscripten.patch` | libffi 3.4.4 | wiregasm `patches/ffi/emscripten.3.4.4.patch` |
| `glib-2.75.0-emscripten.patch` | glib 2.75.0 | wiregasm `patches/glib/emscripten.2.75.0.patch` |
| `libgpg-error-lock-obj-pub.emscripten.h` | libgpg-error 1.46 | wiregasm `patches/gpg-error/lock-obj-pub.emscripten.h` (copied into `src/syscfg/` at build time) |
| `wireshark-4.4.5-emscripten.patch` | Wireshark 4.4.5 | wiregasm `patches/wireshark/wiregasm-patches.patch` |

Keep patches minimal and upstream-able where possible.
