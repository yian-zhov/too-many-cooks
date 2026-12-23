#!/bin/sh
# The part of build.sh that runs inside the container. /tls is this folder, /out gets the files.
set -eu
DEBIAN=20261215T000000Z # The day whose packages are used: the C compiler makes a part of the library.
rm -f /etc/apt/sources.list.d/debian.sources
echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/$DEBIAN bookworm main" > /etc/apt/sources.list
apt-get -qq update && apt-get -qq install -y --no-install-recommends clang llvm > /dev/null
rustup -q target add wasm32-unknown-unknown

mkdir -p /cache /work/src
export CARGO_HOME=/cache/cargo CARGO_TARGET_DIR=/work/target PATH="/cache/cargo/bin:$PATH"
cp -r /tls/Cargo.toml /tls/Cargo.lock /tls/src /tls/roots /work/
cd /work
bindgen=$(sed -n '/^name = "wasm-bindgen"$/{n;s/version = "\(.*\)"/\1/p;}' Cargo.lock)
[ "$(wasm-bindgen --version 2>/dev/null || true)" = "wasm-bindgen $bindgen" ] || CARGO_TARGET_DIR=/work/tools cargo install -q wasm-bindgen-cli --version "$bindgen" --locked

export CC_wasm32_unknown_unknown=clang AR_wasm32_unknown_unknown=llvm-ar
# Paths inside the container must not end up in the file.
RUSTFLAGS="--remap-path-prefix=/cache/cargo=/cargo --remap-path-prefix=$(rustc --print sysroot)=/rust"
export RUSTFLAGS
cargo build -q --release --locked --target wasm32-unknown-unknown ${TEST_ROOTS:+--features test-roots}
wasm-bindgen --target web --no-typescript --out-dir /out --out-name tls target/wasm32-unknown-unknown/release/sealed_tls.wasm

# The licenses of all that is in the file, each text once.
mkdir /work/texts
cargo tree --locked --target wasm32-unknown-unknown -e normal,no-proc-macro --no-dedupe --prefix none --format "{p}|{l}" | sed 's/ (.*)|/|/' | sort -u | grep -v '^sealed-tls ' > /work/crates
{
  echo "tls.js and tls_bg.wasm are built from tls/ in the repository of this site, under its MIT license. They contain these works:"
  echo
  while IFS='|' read -r name license; do
    echo "$name ($license)"
    for file in /cache/cargo/registry/src/*/"$(echo "$name" | sed 's/ v/-/')"/LICENSE*; do
      echo "$name, $(basename "$file")" >> "/work/texts/$(sha256sum "$file" | cut -c 1-64).of"
      cp "$file" "/work/texts/$(sha256sum "$file" | cut -c 1-64)"
    done
  done < /work/crates
  echo "The Rust standard library of $(rustc --version) (MIT OR Apache-2.0), copyright (c) The Rust Project Contributors"
  for names in /work/texts/*.of; do
    printf '\n\n========\n'
    cat "$names"
    printf '========\n\n'
    cat "${names%.of}"
  done
} > /out/LICENSES.txt

echo "# $(rustc --version); $(clang --version | head -1); $(wasm-bindgen --version)"
cd /out && sha256sum tls.js tls_bg.wasm LICENSES.txt
for file in tls.js tls_bg.wasm; do echo "# $file: $(wc -c < $file) bytes, $(gzip -9c $file | wc -c) with gzip"; done
