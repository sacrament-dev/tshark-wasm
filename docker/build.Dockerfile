# Build environment for tshark-wasm.
# Provides emsdk + host toolchain (meson, cmake, flex, bison, lemon) needed to
# cross-compile Wireshark and its dependencies to WebAssembly.
#
# Usage (from repo root):
#   docker build -t tshark-wasm-build:local -f docker/build.Dockerfile .
#   docker run --rm -it -v $PWD:/src -w /src tshark-wasm-build:local bash

ARG EMSDK_VERSION=6.0.11
FROM emscripten/emsdk:${EMSDK_VERSION}
ARG MESON_VERSION=1.12.1

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential \
      cmake \
      ninja-build \
      flex \
      bison \
      gperf \
      pkg-config \
      autoconf \
      automake \
      autopoint \
      libtool \
      gettext \
      python3 \
      python3-pip \
      python3-setuptools \
      python3-packaging \
      git \
      ca-certificates \
      curl \
      xz-utils \
      patch \
      file \
    && rm -rf /var/lib/apt/lists/*

# GLib needs a newer meson than the one Ubuntu has.
RUN pip3 install --no-cache-dir --break-system-packages "meson==${MESON_VERSION}"

# Wireshark's build uses lemon (parser generator) which is vendored in-tree
# and compiled for the host. emcmake needs the host copy, so we ensure
# a native C compiler is present (already provided by build-essential).

WORKDIR /src
