# Patches

Upstream patches required to build dependencies with Emscripten. Each
subdirectory contains numbered `.patch` files applied in order by the
corresponding `deps/Makefile` target.

Expected contents (TODO — populate during M1):

- `glib/` — thread disabling, GIO stubs, `g_get_monotonic_time` shim.
  Adapted from [kleisauke/wasm-vips](https://github.com/kleisauke/wasm-vips)
  and [good-tools/wiregasm](https://github.com/good-tools/wiregasm).
- `libgpg-error/` — autoconf cache primers, `syscfg/lock-obj-pub.wasm32.h`.
- `wireshark/` — host-lemon wiring, `pthread` removal, CPU detection tweaks.

Keep patches minimal and upstream-able where possible.
