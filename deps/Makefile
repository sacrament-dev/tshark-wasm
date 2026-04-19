# Cross-compile Wireshark's C deps to WebAssembly static libs.
#
# Each target: fetch tarball -> extract -> emconfigure/emcmake -> emmake install
# into $(PREFIX). Build order respects link dependencies:
#   libffi -> glib
#   libgpg-error -> libgcrypt
#   pcre2, c-ares   (independent)
#
# zlib is provided by emscripten ports (-sUSE_ZLIB=1) at Wireshark link time,
# so we don't build it here.

include versions.env

ROOT       ?= $(abspath ..)
BUILD      ?= $(ROOT)/build
PREFIX     ?= $(BUILD)/prefix
DEPS_SRC   ?= $(ROOT)/deps/src
DEPS_BUILD ?= $(BUILD)/deps

MAKEFLAGS += --no-print-directory

JOBS ?= $(shell nproc 2>/dev/null || echo 4)

# Common emscripten configure flags.
EM_COMMON_CFLAGS := -O2 -fPIC
EM_COMMON_ENV    := EMMAKEN_JUST_CONFIGURE=1 \
                    CFLAGS="$(EM_COMMON_CFLAGS)" \
                    CXXFLAGS="$(EM_COMMON_CFLAGS)"

.PHONY: all libffi pcre2 cares libgpg-error libgcrypt glib clean
all: libffi pcre2 cares libgpg-error libgcrypt glib

$(DEPS_SRC) $(DEPS_BUILD) $(PREFIX):
	mkdir -p $@

# ---------------------------------------------------------------------------
# libffi
# ---------------------------------------------------------------------------
LIBFFI_TARBALL := libffi-$(LIBFFI_VERSION).tar.gz
LIBFFI_URL     := https://github.com/libffi/libffi/releases/download/v$(LIBFFI_VERSION)/$(LIBFFI_TARBALL)
LIBFFI_SRC     := $(DEPS_SRC)/libffi-$(LIBFFI_VERSION)
LIBFFI_STAMP   := $(DEPS_BUILD)/.libffi.stamp

libffi: $(LIBFFI_STAMP)

$(LIBFFI_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> libffi $(LIBFFI_VERSION)"
	test -f $(DEPS_SRC)/$(LIBFFI_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(LIBFFI_TARBALL) $(LIBFFI_URL)
	test -d $(LIBFFI_SRC) || tar -xzf $(DEPS_SRC)/$(LIBFFI_TARBALL) -C $(DEPS_SRC)
	cd $(LIBFFI_SRC) && \
	  emconfigure ./configure \
	    --host=wasm32-unknown-emscripten \
	    --prefix=$(PREFIX) \
	    --disable-shared --enable-static \
	    --disable-multi-os-directory \
	    --disable-dependency-tracking && \
	  emmake make -j$(JOBS) && \
	  emmake make install
	touch $@

# ---------------------------------------------------------------------------
# PCRE2
# ---------------------------------------------------------------------------
PCRE2_TARBALL := pcre2-$(PCRE2_VERSION).tar.gz
PCRE2_URL     := https://github.com/PCRE2Project/pcre2/releases/download/pcre2-$(PCRE2_VERSION)/$(PCRE2_TARBALL)
PCRE2_SRC     := $(DEPS_SRC)/pcre2-$(PCRE2_VERSION)
PCRE2_STAMP   := $(DEPS_BUILD)/.pcre2.stamp

pcre2: $(PCRE2_STAMP)

$(PCRE2_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> pcre2 $(PCRE2_VERSION)"
	test -f $(DEPS_SRC)/$(PCRE2_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(PCRE2_TARBALL) $(PCRE2_URL)
	test -d $(PCRE2_SRC) || tar -xzf $(DEPS_SRC)/$(PCRE2_TARBALL) -C $(DEPS_SRC)
	cd $(PCRE2_SRC) && \
	  emconfigure ./configure \
	    --host=wasm32-unknown-emscripten \
	    --prefix=$(PREFIX) \
	    --disable-shared --enable-static \
	    --enable-pcre2-8 --enable-pcre2-16 \
	    --disable-pcre2grep-callout \
	    --disable-pcre2test-libreadline && \
	  emmake make -j$(JOBS) && \
	  emmake make install
	touch $@

# ---------------------------------------------------------------------------
# c-ares
# ---------------------------------------------------------------------------
CARES_TARBALL := c-ares-$(CARES_VERSION).tar.gz
CARES_URL     := https://github.com/c-ares/c-ares/releases/download/cares-$(subst .,_,$(CARES_VERSION))/$(CARES_TARBALL)
CARES_SRC     := $(DEPS_SRC)/c-ares-$(CARES_VERSION)
CARES_STAMP   := $(DEPS_BUILD)/.cares.stamp

cares: $(CARES_STAMP)

$(CARES_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> c-ares $(CARES_VERSION)"
	test -f $(DEPS_SRC)/$(CARES_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(CARES_TARBALL) $(CARES_URL)
	test -d $(CARES_SRC) || tar -xzf $(DEPS_SRC)/$(CARES_TARBALL) -C $(DEPS_SRC)
	cd $(CARES_SRC) && \
	  emcmake cmake -S . -B build-wasm \
	    -DCMAKE_INSTALL_PREFIX=$(PREFIX) \
	    -DCMAKE_BUILD_TYPE=Release \
	    -DCARES_SHARED=OFF -DCARES_STATIC=ON \
	    -DCARES_BUILD_TOOLS=OFF -DCARES_BUILD_TESTS=OFF && \
	  emmake cmake --build build-wasm -j$(JOBS) && \
	  emmake cmake --install build-wasm
	touch $@

# ---------------------------------------------------------------------------
# libgpg-error
# ---------------------------------------------------------------------------
LIBGPG_ERROR_TARBALL := libgpg-error-$(LIBGPG_ERROR_VERSION).tar.bz2
LIBGPG_ERROR_URL     := https://gnupg.org/ftp/gcrypt/libgpg-error/$(LIBGPG_ERROR_TARBALL)
LIBGPG_ERROR_SRC     := $(DEPS_SRC)/libgpg-error-$(LIBGPG_ERROR_VERSION)
LIBGPG_ERROR_STAMP   := $(DEPS_BUILD)/.libgpg-error.stamp

libgpg-error: $(LIBGPG_ERROR_STAMP)

# NOTE: libgpg-error historically requires cross-compile knobs that emscripten
# trips over (syscfg selection, getrandom feature tests). Upstream patches or
# autoconf cache primers are typically needed; leave a TODO marker so we fail
# loudly with guidance instead of silently producing a half-built tree.
$(LIBGPG_ERROR_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> libgpg-error $(LIBGPG_ERROR_VERSION)"
	test -f $(DEPS_SRC)/$(LIBGPG_ERROR_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(LIBGPG_ERROR_TARBALL) $(LIBGPG_ERROR_URL)
	test -d $(LIBGPG_ERROR_SRC) || tar -xjf $(DEPS_SRC)/$(LIBGPG_ERROR_TARBALL) -C $(DEPS_SRC)
	@echo "TODO: libgpg-error needs a syscfg (e.g. src/syscfg/lock-obj-pub.wasm32-unknown-emscripten.h)"
	@echo "      and likely autoconf cache primers. See patches/libgpg-error/ when added."
	cd $(LIBGPG_ERROR_SRC) && \
	  emconfigure ./configure \
	    --host=wasm32-unknown-emscripten \
	    --prefix=$(PREFIX) \
	    --disable-shared --enable-static \
	    --disable-doc --disable-tests --disable-nls \
	    --disable-languages && \
	  emmake make -j$(JOBS) && \
	  emmake make install
	touch $@

# ---------------------------------------------------------------------------
# libgcrypt
# ---------------------------------------------------------------------------
LIBGCRYPT_TARBALL := libgcrypt-$(LIBGCRYPT_VERSION).tar.bz2
LIBGCRYPT_URL     := https://gnupg.org/ftp/gcrypt/libgcrypt/$(LIBGCRYPT_TARBALL)
LIBGCRYPT_SRC     := $(DEPS_SRC)/libgcrypt-$(LIBGCRYPT_VERSION)
LIBGCRYPT_STAMP   := $(DEPS_BUILD)/.libgcrypt.stamp

libgcrypt: libgpg-error $(LIBGCRYPT_STAMP)

$(LIBGCRYPT_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> libgcrypt $(LIBGCRYPT_VERSION)"
	test -f $(DEPS_SRC)/$(LIBGCRYPT_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(LIBGCRYPT_TARBALL) $(LIBGCRYPT_URL)
	test -d $(LIBGCRYPT_SRC) || tar -xjf $(DEPS_SRC)/$(LIBGCRYPT_TARBALL) -C $(DEPS_SRC)
	cd $(LIBGCRYPT_SRC) && \
	  emconfigure ./configure \
	    --host=wasm32-unknown-emscripten \
	    --prefix=$(PREFIX) \
	    --with-gpg-error-prefix=$(PREFIX) \
	    --disable-shared --enable-static \
	    --disable-doc --disable-asm \
	    --disable-amd64-as-feature-detection \
	    --disable-avx-support --disable-avx2-support \
	    --disable-padlock-support --disable-aesni-support \
	    --disable-neon-support --disable-arm-crypto-support && \
	  emmake make -j$(JOBS) && \
	  emmake make install
	touch $@

# ---------------------------------------------------------------------------
# GLib (hardest)
# ---------------------------------------------------------------------------
# GLib uses meson+ninja. An emscripten cross file plus several upstream
# patches (sourced from kleisauke/wasm-vips) are required. We leave the
# skeleton here and a TODO for the cross file and patch set.
GLIB_MAJOR_MINOR := $(basename $(GLIB_VERSION))
GLIB_TARBALL     := glib-$(GLIB_VERSION).tar.xz
GLIB_URL         := https://download.gnome.org/sources/glib/$(GLIB_MAJOR_MINOR)/$(GLIB_TARBALL)
GLIB_SRC         := $(DEPS_SRC)/glib-$(GLIB_VERSION)
GLIB_STAMP       := $(DEPS_BUILD)/.glib.stamp

glib: libffi pcre2 $(GLIB_STAMP)

$(GLIB_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> glib $(GLIB_VERSION)"
	test -f $(DEPS_SRC)/$(GLIB_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(GLIB_TARBALL) $(GLIB_URL)
	test -d $(GLIB_SRC) || tar -xJf $(DEPS_SRC)/$(GLIB_TARBALL) -C $(DEPS_SRC)
	@echo "TODO: apply patches from patches/glib/ (thread/GIO stubs for WASM)"
	@echo "TODO: provide meson cross file deps/cross/emscripten.ini"
	cd $(GLIB_SRC) && \
	  PKG_CONFIG_PATH=$(PREFIX)/lib/pkgconfig \
	  meson setup build-wasm \
	    --cross-file $(ROOT)/deps/cross/emscripten.ini \
	    --prefix=$(PREFIX) \
	    --default-library=static \
	    --buildtype=release \
	    -Dtests=false -Dnls=disabled -Dman-pages=disabled \
	    -Dlibmount=disabled -Dselinux=disabled \
	    -Dxattr=false && \
	  meson compile -C build-wasm && \
	  meson install -C build-wasm
	touch $@

clean:
	rm -rf $(DEPS_BUILD) $(PREFIX)
