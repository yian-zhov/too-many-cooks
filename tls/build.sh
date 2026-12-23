#!/bin/sh
# Builds the TLS library for the browser, in a container with fixed versions of everything, so that anyone gets the same bytes.
# usage: tls/build.sh NEW_DIR [FOLDER_WITH_TEST_ROOTS]
# Then copy tls.js, tls_bg.wasm and LICENSES.txt to public/lib/sealed-tls-VERSION/, and the printed lines to tls/BUILT.
# With the second argument the library trusts amazon.pem and google.pem from that folder instead, for tests only. Never ship that one.
# CACHE=DIR keeps what was downloaded for the next time.
set -eu
IMAGE=rust:1-slim-bookworm@sha256:47145dcd375f5f2a29b245a79009b5a341c6001cf42e9bff5f5e5ab9f4abf16a
here=$(cd "$(dirname "$0")" && pwd)
mkdir "$1"
out=$(cd "$1" && pwd)
if [ $# -gt 1 ]; then roots=$(cd "$2" && pwd); set -- -v "$roots:/test-roots:ro" -e TEST_ROOTS=/test-roots; else set --; fi
if [ -n "${CACHE:-}" ]; then mkdir -p "$CACHE"; set -- "$@" -v "$(cd "$CACHE" && pwd):/cache"; fi
docker run --rm --init --name sealed-tls-build --memory 2g --cpus 2 "$@" -v "$here:/tls:ro" -v "$out:/out" "$IMAGE" sh /tls/in-container.sh
