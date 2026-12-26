# Top-level orchestration for tshark-wasm.
#
# Targets:
#   make docker-image   Build the emsdk-based build image.
#   make shell          Drop into a container shell with the repo mounted.
#   make deps           Cross-compile all C deps to WASM static libs.
#   make wireshark      Cross-compile Wireshark (tshark, text2pcap, sharkd) to WASM.
#   make all            deps + wireshark.
#   make clean          Remove build/ but keep downloaded sources.
#   make distclean      Remove build/ and deps/src/.

include deps/versions.env

ROOT          := $(CURDIR)
BUILD         := $(ROOT)/build
PREFIX        := $(BUILD)/prefix
DEPS_SRC      := $(ROOT)/deps/src
DEPS_BUILD    := $(BUILD)/deps
WIRESHARK_DIR := $(ROOT)/vendor/wireshark
WIRESHARK_BUILD := $(BUILD)/wireshark

DOCKER_IMAGE  := tshark-wasm-build:local

export ROOT BUILD PREFIX DEPS_SRC DEPS_BUILD

.PHONY: all deps wireshark js smoke smoke-cli smoke-worker smoke-parity smoke-browser clean distclean docker-image shell print-env

all: deps wireshark js

docker-image:
	docker build \
	  --build-arg EMSDK_VERSION=$(EMSDK_VERSION) \
	  --build-arg MESON_VERSION=$(MESON_VERSION) \
	  -t $(DOCKER_IMAGE) \
	  -f docker/build.Dockerfile .

shell: docker-image
	docker run --rm -it -v $(ROOT):/src -w /src $(DOCKER_IMAGE) bash

deps:
	$(MAKE) -C deps all

wireshark: deps
	./scripts/build-wireshark.sh

js:
	# `build-js.sh` asserts build/wireshark/run/tshark.{js,wasm} exists;
	# callers that need a fresh wasm artifact should invoke `make wireshark`
	# before `make js` (or `make all`). Keeping them decoupled lets
	# `make smoke` work without re-entering the wireshark build.
	./scripts/build-js.sh

smoke: smoke-cli smoke-worker smoke-parity

smoke-cli:
	# emsdk's PATH has /opt/emsdk (a dir containing node/) listed before the
	# real node, and make's internal exec hits the directory first. Route
	# through /usr/bin/env so PATH search skips non-executable entries.
	env node scripts/smoke-test.js

smoke-worker: js
	env node scripts/smoke-worker.js

# The worker must match the Go server on samples/packets.json.
smoke-parity: js
	env node scripts/smoke-parity.js

# M3.3 in-browser smoke. Not wired into the default `make smoke` target
# because it requires Playwright + a real chromium (~120 MB download).
# CI runs this after `npx playwright install chromium --with-deps`.
smoke-browser: js
	env node scripts/smoke-browser.js

clean:
	rm -rf $(BUILD)

distclean: clean
	rm -rf $(DEPS_SRC)

print-env:
	@echo "ROOT=$(ROOT)"
	@echo "BUILD=$(BUILD)"
	@echo "PREFIX=$(PREFIX)"
	@echo "WIRESHARK_TAG=$(WIRESHARK_TAG)"
	@echo "EMSDK_VERSION=$(EMSDK_VERSION)"
