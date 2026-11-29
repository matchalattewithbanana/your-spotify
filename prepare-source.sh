#!/bin/sh
set -eu
revision=fdd81ef89119159eac375fa2422d83e1765cff5e
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
dest=${1:-"$here/source"}
mkdir -p "$dest"
if [ -n "$(ls -A "$dest")" ]; then echo "Source destination must be empty" >&2; exit 1; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat "$here"/patches/patch-* > "$tmp/import.patch.gz"
echo "a052fda2f4b2b19534db24e229318cabd9c46a6579d3fcdc9ae194dd60bd19f6  $tmp/import.patch.gz" | sha256sum -c -
gzip -dc "$tmp/import.patch.gz" > "$tmp/import.patch"
curl --fail --location --retry 3 --silent --show-error "https://codeload.github.com/Yooooomi/your_spotify/tar.gz/$revision" -o "$tmp/upstream.tar.gz"
tar -xzf "$tmp/upstream.tar.gz" --strip-components=1 -C "$dest"
patch --batch --forward -d "$dest" -p1 < "$tmp/import.patch"
