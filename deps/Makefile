# Cross-compile Wireshark's C deps to WebAssembly static libs.
#
# Based on good-tools/wiregasm's mk/deps/ (GPLv2). Versions and patches
# are matched to that project's known-good set.
#
# Build order honors link dependencies:
#   libffi, pcre2          -> glib
#   libgpg-error           -> libgcrypt
#   c-ares, nghttp2,
#   libxml2, lua           -> (independent)
#
# zlib is supplied by emscripten ports (-sUSE_ZLIB=1) at Wireshark link time.

include versions.env

ROOT       ?= $(abspath ..)
BUILD      ?= $(ROOT)/build
PREFIX     ?= $(BUILD)/prefix
DEPS_SRC   ?= $(ROOT)/deps/src
DEPS_BUILD ?= $(BUILD)/deps
PATCHES    := $(ROOT)/deps/patches
CROSSFILE  := $(ROOT)/deps/cross/emscripten.ini

JOBS ?= $(shell nproc 2>/dev/null || echo 4)
HOST := wasm32-unknown-emscripten
BUILD_TRIPLE := x86_64-linux

# autoconf: bypass gtkdocize in reconf
export GTKDOCIZE := true

# pkg-config must see our prefix
export PKG_CONFIG_PATH := $(PREFIX)/lib/pkgconfig
export EM_PKG_CONFIG_PATH := $(PKG_CONFIG_PATH)

# Common configure flags for autotools deps
HOSTCONF := \
  --prefix=$(PREFIX) \
  --libdir=$(PREFIX)/lib \
  --includedir=$(PREFIX)/include \
  --datarootdir=$(PREFIX)/share \
  --build=$(BUILD_TRIPLE) --host=$(HOST) --target=$(HOST) \
  --enable-static --disable-shared --disable-dependency-tracking

MAKEFLAGS += --no-print-directory

.PHONY: all zlib libffi pcre2 cares libgpg-error libgcrypt glib nghttp2 libxml2 lua clean
all: zlib libffi pcre2 cares libgpg-error libgcrypt glib nghttp2 libxml2 lua

$(DEPS_SRC) $(DEPS_BUILD) $(PREFIX):
	mkdir -p $@

# ---------------------------------------------------------------------------
# zlib
# ---------------------------------------------------------------------------
ZLIB_TARBALL := zlib-$(ZLIB_VERSION).tar.gz
ZLIB_URL     := https://github.com/madler/zlib/archive/refs/tags/v$(ZLIB_VERSION).tar.gz
ZLIB_SRC     := $(DEPS_SRC)/zlib-$(ZLIB_VERSION)
ZLIB_BUILD   := $(DEPS_BUILD)/zlib
ZLIB_STAMP   := $(DEPS_BUILD)/.zlib.stamp

zlib: $(ZLIB_STAMP)

$(ZLIB_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> zlib $(ZLIB_VERSION)"
	test -f $(DEPS_SRC)/$(ZLIB_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(ZLIB_TARBALL) $(ZLIB_URL)
	rm -rf $(ZLIB_SRC) $(ZLIB_BUILD)
	tar -xzf $(DEPS_SRC)/$(ZLIB_TARBALL) -C $(DEPS_SRC)
	mv $(DEPS_SRC)/zlib-$(ZLIB_VERSION) $(ZLIB_SRC) 2>/dev/null || true
	mkdir -p $(ZLIB_BUILD)
	cd $(ZLIB_SRC) && emconfigure ./configure --prefix=$(PREFIX) --static
	emmake make -C $(ZLIB_SRC) -j$(JOBS)
	emmake make -C $(ZLIB_SRC) install
	touch $@

# ---------------------------------------------------------------------------
# libffi
# ---------------------------------------------------------------------------
LIBFFI_TARBALL := libffi-$(LIBFFI_VERSION).tar.gz
LIBFFI_URL     := https://github.com/libffi/libffi/releases/download/v$(LIBFFI_VERSION)/$(LIBFFI_TARBALL)
LIBFFI_SRC     := $(DEPS_SRC)/libffi-$(LIBFFI_VERSION)
LIBFFI_BUILD   := $(DEPS_BUILD)/libffi
LIBFFI_STAMP   := $(DEPS_BUILD)/.libffi.stamp

libffi: $(LIBFFI_STAMP)

$(LIBFFI_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> libffi $(LIBFFI_VERSION)"
	test -f $(DEPS_SRC)/$(LIBFFI_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(LIBFFI_TARBALL) $(LIBFFI_URL)
	rm -rf $(LIBFFI_SRC) $(LIBFFI_BUILD)
	tar -xzf $(DEPS_SRC)/$(LIBFFI_TARBALL) -C $(DEPS_SRC)
	cd $(LIBFFI_SRC) && autoreconf -fiv
	mkdir -p $(LIBFFI_BUILD)
	cd $(LIBFFI_BUILD) && emconfigure $(LIBFFI_SRC)/configure $(HOSTCONF)
	emmake make -C $(LIBFFI_BUILD) -j$(JOBS)
	emmake make -C $(LIBFFI_BUILD) install
	touch $@

# ---------------------------------------------------------------------------
# PCRE2
# ---------------------------------------------------------------------------
PCRE2_TARBALL := pcre2-$(PCRE2_VERSION).tar.bz2
PCRE2_URL     := https://github.com/PCRE2Project/pcre2/releases/download/pcre2-$(PCRE2_VERSION)/$(PCRE2_TARBALL)
PCRE2_SRC     := $(DEPS_SRC)/pcre2-$(PCRE2_VERSION)
PCRE2_BUILD   := $(DEPS_BUILD)/pcre2
PCRE2_STAMP   := $(DEPS_BUILD)/.pcre2.stamp

pcre2: $(PCRE2_STAMP)

$(PCRE2_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> pcre2 $(PCRE2_VERSION)"
	test -f $(DEPS_SRC)/$(PCRE2_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(PCRE2_TARBALL) $(PCRE2_URL)
	rm -rf $(PCRE2_SRC) $(PCRE2_BUILD)
	tar -xjf $(DEPS_SRC)/$(PCRE2_TARBALL) -C $(DEPS_SRC)
	cd $(PCRE2_SRC) && autoreconf -fiv
	mkdir -p $(PCRE2_BUILD)
	cd $(PCRE2_BUILD) && emconfigure $(PCRE2_SRC)/configure $(HOSTCONF) \
	  --enable-pcre2-8 --enable-pcre2-16
	emmake make -C $(PCRE2_BUILD) -j$(JOBS)
	emmake make -C $(PCRE2_BUILD) install
	# Wireshark's FindGLIB2 still probes for plain libpcre when statically
	# linking; alias to libpcre2-8 so the link succeeds.
	ln -sf libpcre2-8.a $(PREFIX)/lib/libpcre.a
	touch $@

# ---------------------------------------------------------------------------
# c-ares
# ---------------------------------------------------------------------------
CARES_TARBALL := c-ares-$(CARES_VERSION).tar.gz
CARES_URL     := https://github.com/c-ares/c-ares/releases/download/v$(CARES_VERSION)/$(CARES_TARBALL)
CARES_SRC     := $(DEPS_SRC)/c-ares-$(CARES_VERSION)
CARES_BUILD   := $(DEPS_BUILD)/c-ares
CARES_STAMP   := $(DEPS_BUILD)/.cares.stamp

cares: $(CARES_STAMP)

$(CARES_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> c-ares $(CARES_VERSION)"
	test -f $(DEPS_SRC)/$(CARES_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(CARES_TARBALL) $(CARES_URL)
	rm -rf $(CARES_SRC) $(CARES_BUILD)
	tar -xzf $(DEPS_SRC)/$(CARES_TARBALL) -C $(DEPS_SRC)
	cd $(CARES_SRC) && autoreconf -fiv
	mkdir -p $(CARES_BUILD)
	# Emscripten declares getrandom() but doesn't implement it. Threads would
	# force pthreads on the whole module.
	cd $(CARES_BUILD) && emconfigure $(CARES_SRC)/configure $(HOSTCONF) \
	  --disable-cares-threads --disable-tests ac_cv_have_decl_getrandom=no
	emmake make -C $(CARES_BUILD) -j$(JOBS)
	emmake make -C $(CARES_BUILD) install
	touch $@

# ---------------------------------------------------------------------------
# libgpg-error
# ---------------------------------------------------------------------------
LIBGPG_ERROR_TARBALL := libgpg-error-$(LIBGPG_ERROR_VERSION).tar.gz
LIBGPG_ERROR_URL     := https://github.com/gpg/libgpg-error/archive/refs/tags/libgpg-error-$(LIBGPG_ERROR_VERSION).tar.gz
LIBGPG_ERROR_SRC     := $(DEPS_SRC)/libgpg-error-libgpg-error-$(LIBGPG_ERROR_VERSION)
LIBGPG_ERROR_BUILD   := $(DEPS_BUILD)/libgpg-error
LIBGPG_ERROR_STAMP   := $(DEPS_BUILD)/.libgpg-error.stamp

libgpg-error: $(LIBGPG_ERROR_STAMP)

$(LIBGPG_ERROR_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> libgpg-error $(LIBGPG_ERROR_VERSION)"
	test -f $(DEPS_SRC)/$(LIBGPG_ERROR_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(LIBGPG_ERROR_TARBALL) $(LIBGPG_ERROR_URL)
	rm -rf $(LIBGPG_ERROR_SRC) $(LIBGPG_ERROR_BUILD)
	tar -xzf $(DEPS_SRC)/$(LIBGPG_ERROR_TARBALL) -C $(DEPS_SRC)
	cd $(LIBGPG_ERROR_SRC) && autoreconf -fiv
	mkdir -p $(LIBGPG_ERROR_BUILD)
	# Without --disable-threads, configure reads the lock object layout with the
	# host's objdump, which can't read wasm objects.
	cd $(LIBGPG_ERROR_BUILD) && emconfigure $(LIBGPG_ERROR_SRC)/configure $(HOSTCONF) \
	  --disable-threads --disable-nls --disable-languages --disable-tests --disable-doc
	emmake make -C $(LIBGPG_ERROR_BUILD) -j$(JOBS) pre_mkheader_cmds=true bin_PROGRAMS=
	emmake make -C $(LIBGPG_ERROR_BUILD) pre_mkheader_cmds=true bin_PROGRAMS= install
	# libgcrypt's configure probes for gpg-error-config; it's superseded by
	# gpgrt-config in newer releases, so provide a shim.
	ln -sf gpgrt-config $(PREFIX)/bin/gpg-error-config
	touch $@

# ---------------------------------------------------------------------------
# libgcrypt
# ---------------------------------------------------------------------------
LIBGCRYPT_TARBALL := libgcrypt-$(LIBGCRYPT_VERSION).tar.gz
LIBGCRYPT_URL     := https://github.com/gpg/libgcrypt/archive/refs/tags/libgcrypt-$(LIBGCRYPT_VERSION).tar.gz
LIBGCRYPT_SRC     := $(DEPS_SRC)/libgcrypt-libgcrypt-$(LIBGCRYPT_VERSION)
LIBGCRYPT_BUILD   := $(DEPS_BUILD)/libgcrypt
LIBGCRYPT_STAMP   := $(DEPS_BUILD)/.libgcrypt.stamp

libgcrypt: libgpg-error $(LIBGCRYPT_STAMP)

$(LIBGCRYPT_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> libgcrypt $(LIBGCRYPT_VERSION)"
	test -f $(DEPS_SRC)/$(LIBGCRYPT_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(LIBGCRYPT_TARBALL) $(LIBGCRYPT_URL)
	rm -rf $(LIBGCRYPT_SRC) $(LIBGCRYPT_BUILD)
	tar -xzf $(DEPS_SRC)/$(LIBGCRYPT_TARBALL) -C $(DEPS_SRC)
	cd $(LIBGCRYPT_SRC) && patch -fp1 < $(PATCHES)/libgcrypt-$(LIBGCRYPT_VERSION)-emscripten.patch
	cd $(LIBGCRYPT_SRC) && autoreconf -fiv
	mkdir -p $(LIBGCRYPT_BUILD)
	# sha3: md.c and kdf.c use the Keccak code even when it's not enabled.
	cd $(LIBGCRYPT_BUILD) && emconfigure $(LIBGCRYPT_SRC)/configure $(HOSTCONF) \
	  --with-gpg-error-prefix=$(PREFIX) \
	  --enable-ciphers=aes,des,rfc2268,arcfour,chacha20 \
	  --enable-digests=sha1,md5,rmd160,sha256,sha512,blake2,sha3 \
	  --enable-pubkey-ciphers=dsa,rsa,ecc \
	  --disable-doc
	emmake make -C $(LIBGCRYPT_BUILD) -j$(JOBS)
	emmake make -C $(LIBGCRYPT_BUILD) install
	touch $@

# ---------------------------------------------------------------------------
# GLib (meson-based, patched for wasm)
# ---------------------------------------------------------------------------
GLIB_TARBALL := glib-$(GLIB_VERSION).tar.gz
GLIB_URL     := https://github.com/GNOME/glib/archive/refs/tags/$(GLIB_VERSION).tar.gz
GLIB_SRC     := $(DEPS_SRC)/glib-$(GLIB_VERSION)
GLIB_BUILD   := $(DEPS_BUILD)/glib
GLIB_STAMP   := $(DEPS_BUILD)/.glib.stamp

glib: libffi pcre2 zlib $(GLIB_STAMP)

$(GLIB_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> glib $(GLIB_VERSION)"
	test -f $(DEPS_SRC)/$(GLIB_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(GLIB_TARBALL) $(GLIB_URL)
	rm -rf $(GLIB_SRC) $(GLIB_BUILD)
	tar -xzf $(DEPS_SRC)/$(GLIB_TARBALL) -C $(DEPS_SRC)
	cd $(GLIB_SRC) && patch -fp1 < $(PATCHES)/glib-$(GLIB_VERSION)-emscripten.patch
	# The GitHub tarball doesn't resolve gvdb submodule. Fetch via GitHub mirror
	# (gitlab.gnome.org is not reachable from CI).
	test -f $(DEPS_SRC)/gvdb-$(GVDB_COMMIT).tar.gz || \
	  curl -fsSL -o $(DEPS_SRC)/gvdb-$(GVDB_COMMIT).tar.gz \
	    https://github.com/GNOME/gvdb/archive/$(GVDB_COMMIT).tar.gz
	rm -rf $(GLIB_SRC)/subprojects/gvdb
	tar -xzf $(DEPS_SRC)/gvdb-$(GVDB_COMMIT).tar.gz -C $(GLIB_SRC)/subprojects
	mv $(GLIB_SRC)/subprojects/gvdb-$(GVDB_COMMIT) $(GLIB_SRC)/subprojects/gvdb
	meson setup $(GLIB_BUILD) $(GLIB_SRC) \
	  --cross-file $(CROSSFILE) \
	  --prefix=$(PREFIX) \
	  --libdir=lib \
	  --default-library=static \
	  --buildtype=release \
	  --backend=ninja \
	  --force-fallback-for=gvdb \
	  --wrap-mode=nodownload \
	  -Dselinux=disabled -Dxattr=false -Dlibmount=disabled \
	  -Dnls=disabled -Dtests=false -Dintrospection=disabled \
	  -Dglib_assert=false -Dglib_checks=false
	meson compile -C $(GLIB_BUILD)
	meson install -C $(GLIB_BUILD)
	# Wireshark takes its link flags from here. The wasm programs are
	# single-threaded, and -pthread would ask for shared memory.
	sed -i -e 's/ -pthread//g' -e 's/ -sPTHREAD_POOL_SIZE=[0-9]*//g' $(PREFIX)/lib/pkgconfig/g*-2.0.pc
	touch $@

# ---------------------------------------------------------------------------
# nghttp2 (HTTP/2 dissector support)
# ---------------------------------------------------------------------------
NGHTTP2_TARBALL := nghttp2-$(NGHTTP2_VERSION).tar.xz
NGHTTP2_URL     := https://github.com/nghttp2/nghttp2/releases/download/v$(NGHTTP2_VERSION)/$(NGHTTP2_TARBALL)
NGHTTP2_SRC     := $(DEPS_SRC)/nghttp2-$(NGHTTP2_VERSION)
NGHTTP2_BUILD   := $(DEPS_BUILD)/nghttp2
NGHTTP2_STAMP   := $(DEPS_BUILD)/.nghttp2.stamp

nghttp2: $(NGHTTP2_STAMP)

$(NGHTTP2_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> nghttp2 $(NGHTTP2_VERSION)"
	test -f $(DEPS_SRC)/$(NGHTTP2_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(NGHTTP2_TARBALL) $(NGHTTP2_URL)
	rm -rf $(NGHTTP2_SRC) $(NGHTTP2_BUILD)
	tar -xJf $(DEPS_SRC)/$(NGHTTP2_TARBALL) -C $(DEPS_SRC)
	cd $(NGHTTP2_SRC) && autoreconf -fiv
	mkdir -p $(NGHTTP2_BUILD)
	cd $(NGHTTP2_BUILD) && emconfigure $(NGHTTP2_SRC)/configure $(HOSTCONF) \
	  --enable-lib-only
	emmake make -C $(NGHTTP2_BUILD) -j$(JOBS)
	emmake make -C $(NGHTTP2_BUILD) install
	touch $@

# ---------------------------------------------------------------------------
# libxml2 (required by Wireshark 5)
# ---------------------------------------------------------------------------
LIBXML2_TARBALL := libxml2-$(LIBXML2_VERSION).tar.gz
LIBXML2_URL     := https://github.com/GNOME/libxml2/archive/refs/tags/v$(LIBXML2_VERSION).tar.gz
LIBXML2_SRC     := $(DEPS_SRC)/libxml2-$(LIBXML2_VERSION)
LIBXML2_BUILD   := $(DEPS_BUILD)/libxml2
LIBXML2_STAMP   := $(DEPS_BUILD)/.libxml2.stamp

libxml2: $(LIBXML2_STAMP)

$(LIBXML2_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> libxml2 $(LIBXML2_VERSION)"
	test -f $(DEPS_SRC)/$(LIBXML2_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(LIBXML2_TARBALL) $(LIBXML2_URL)
	rm -rf $(LIBXML2_SRC) $(LIBXML2_BUILD)
	tar -xzf $(DEPS_SRC)/$(LIBXML2_TARBALL) -C $(DEPS_SRC)
	cd $(LIBXML2_SRC) && autoreconf -fiv
	mkdir -p $(LIBXML2_BUILD)
	cd $(LIBXML2_BUILD) && emconfigure $(LIBXML2_SRC)/configure $(HOSTCONF) \
	  --without-python --without-threads --without-http --without-ftp \
	  --without-modules --without-zlib --without-lzma --without-debug
	emmake make -C $(LIBXML2_BUILD) -j$(JOBS)
	emmake make -C $(LIBXML2_BUILD) install
	touch $@

# ---------------------------------------------------------------------------
# Lua (for dissectors written in Lua)
# ---------------------------------------------------------------------------
LUA_TARBALL := lua-$(LUA_VERSION).tar.gz
LUA_URL     := https://github.com/lua/lua/archive/refs/tags/v$(LUA_VERSION).tar.gz
LUA_SRC     := $(DEPS_SRC)/lua-$(LUA_VERSION)
LUA_BUILD   := $(DEPS_BUILD)/lua
LUA_STAMP   := $(DEPS_BUILD)/.lua.stamp

# Without a platform such as LUA_USE_LINUX, Lua has no io.popen and can't load
# shared libraries. l_system makes os.execute fail too: under Node.js,
# Emscripten's system() would run the command on the computer itself.
LUA_CFLAGS := -O2 -D'l_system(cmd)=((cmd) == NULL ? 0 : -1)'

lua: $(LUA_STAMP)

$(LUA_STAMP): | $(DEPS_SRC) $(DEPS_BUILD) $(PREFIX)
	@echo "==> lua $(LUA_VERSION)"
	test -f $(DEPS_SRC)/$(LUA_TARBALL) || \
	  curl -fsSL -o $(DEPS_SRC)/$(LUA_TARBALL) $(LUA_URL)
	rm -rf $(LUA_SRC) $(LUA_BUILD)
	tar -xzf $(DEPS_SRC)/$(LUA_TARBALL) -C $(DEPS_SRC)
	mkdir -p $(LUA_BUILD) $(PREFIX)/include $(PREFIX)/lib
	# These are not part of the library: the interpreter, and the tests.
	rm $(LUA_SRC)/lua.c $(LUA_SRC)/ltests.c
	cd $(LUA_BUILD) && emcc $(LUA_CFLAGS) -c $(LUA_SRC)/l*.c
	emar rcs $(PREFIX)/lib/liblua.a $(LUA_BUILD)/*.o
	cp $(addprefix $(LUA_SRC)/,lua.h luaconf.h lualib.h lauxlib.h) $(PREFIX)/include/
	touch $@

clean:
	rm -rf $(DEPS_BUILD) $(PREFIX)
