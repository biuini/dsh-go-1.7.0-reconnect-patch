#!/bin/sh
# Download the pinned upstream source tarball, verify it, and extract it to ./work.
set -eu

TAG=v1.7.0
SHA256=780e4f94f6e7255a064dd3b6ef4d3b20cc61c0300dd56e7d857e4dd30463785f
URL="https://codeload.github.com/ccch1mneyyy/dsh-go/tar.gz/refs/tags/$TAG"
HERE=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
WORK="$HERE/work"
TARBALL="$WORK/dsh-go-$TAG.tar.gz"

mkdir -p "$WORK"
if [ ! -f "$TARBALL" ]; then
  echo "downloading $URL"
  curl -fL --retry 3 -o "$TARBALL.part" "$URL"
  mv "$TARBALL.part" "$TARBALL"
fi

echo "$SHA256  $TARBALL" | sha256sum -c -

rm -rf "$WORK/dsh-Go-1.7.0"
tar xzf "$TARBALL" -C "$WORK" --no-same-owner --no-same-permissions

echo "extracted to $WORK/dsh-Go-1.7.0"
echo "next: cd $WORK/dsh-Go-1.7.0 && git apply $HERE/patches/0001-reconnect-on-transport-close-codes.patch"
