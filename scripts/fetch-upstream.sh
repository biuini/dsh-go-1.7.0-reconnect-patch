#!/bin/sh
# 按 upstream.env 钉住的版本下载上游源码、校验 SHA-256、解压到 ./work，并打上补丁。
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
. "$HERE/upstream.env"

WORK="$HERE/work"
TARBALL="$WORK/dsh-go-$UPSTREAM_TAG.tar.gz"
SRC="$WORK/upstream-src"

mkdir -p "$WORK"
if [ ! -f "$TARBALL" ]; then
  echo "downloading $UPSTREAM_TARBALL_URL"
  curl -fL --retry 3 -o "$TARBALL.part" "$UPSTREAM_TARBALL_URL"
  mv "$TARBALL.part" "$TARBALL"
fi

echo "$UPSTREAM_TARBALL_SHA256  $TARBALL" | sha256sum -c -

rm -rf "$SRC"
root=$(tar tzf "$TARBALL" | head -n 1 | cut -d/ -f1)
tar xzf "$TARBALL" -C "$WORK" --no-same-owner --no-same-permissions
mv "$WORK/$root" "$SRC"

echo "extracted $UPSTREAM_TAG to $SRC"
echo "applying patches"
for p in "$HERE"/patches/*.patch; do
  echo "  ${p##*/}"
  ( cd "$SRC" && patch -p1 -i "$p" )
done
echo "done: $SRC"
