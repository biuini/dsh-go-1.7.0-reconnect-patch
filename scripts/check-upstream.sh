#!/bin/sh
# 检查上游是否有新版本，并验证补丁是否仍能干净应用、关闭语义是否被上游改过。
#
# 退出码：0 = 无更新或补丁可应用；2 = 上游有新版本；3 = 补丁与新版本冲突。
# 供人和 GitHub Actions 共用：最后一行固定输出 RESULT=<none|new|conflict>。
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
. "$HERE/upstream.env"
WORK="$HERE/work"
mkdir -p "$WORK"

latest=$(curl -fsSL --retry 3 "https://api.github.com/repos/$UPSTREAM_REPO/releases/latest" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"])')

echo "pinned: $UPSTREAM_TAG"
echo "latest: $latest"

if [ "$latest" = "$UPSTREAM_TAG" ]; then
  echo "上游无新版本。校验当前钉住的补丁能否应用："
else
  echo "上游已发布新版本 $latest，下载并验证补丁："
fi

tarball="$WORK/dsh-go-$latest.tar.gz"
if [ ! -f "$tarball" ]; then
  curl -fL --retry 3 -o "$tarball.part" \
    "https://codeload.github.com/$UPSTREAM_REPO/tar.gz/refs/tags/$latest"
  mv "$tarball.part" "$tarball"
fi

src="$WORK/upstream-src"
rm -rf "$src"
root=$(tar tzf "$tarball" | head -n 1 | cut -d/ -f1)
tar xzf "$tarball" -C "$WORK" --no-same-owner --no-same-permissions
mv "$WORK/$root" "$src"

echo
echo "== 补丁可应用性 =="
applies=1
for p in "$HERE"/patches/*.patch; do
  name=${p##*/}
  if ( cd "$src" && patch -p1 --dry-run --silent -i "$p" ) 2>"$WORK/apply.err"; then
    echo "  $name: 可干净应用"
  else
    echo "  $name: 冲突"
    ( cd "$src" && patch -p1 --dry-run -i "$p" ) 2>&1 | grep -E "FAILED|Hunk" | sed 's/^/    /' || true
    applies=0
  fi
done
if [ "$applies" = 0 ]; then
  mkdir -p "$WORK/conflict"
  cp "$src/$SEMANTICS_PATH" "$WORK/conflict/close_semantics.dart"
  cp "$src/$TEST_PATH" "$WORK/conflict/control_close_test.dart"
  cp "$src/app/lib/ui/fx/metal/metal_shader.dart" "$WORK/conflict/metal_shader.dart" 2>/dev/null || true
  cp "$src/app/lib/ui/fx/voice_glow/voice_beam.dart" "$WORK/conflict/voice_beam.dart" 2>/dev/null || true
  echo "上游对应文件已复制到 work/conflict/ 供手工移植。"
fi

echo
echo "== 关闭语义是否已被上游改动 =="
upstream_retry=$(grep -n 'retryable:' "$src/$SEMANTICS_PATH" || true)
if printf '%s' "$upstream_retry" | grep -q 'transportClose'; then
  echo "上游已采用同类修法，补丁可能不再需要："
  echo "  $upstream_retry"
  semantics_changed=1
else
  echo "上游仍按固定白名单判定："
  echo "  $upstream_retry"
  semantics_changed=0
fi

echo
if [ "$latest" = "$UPSTREAM_TAG" ]; then
  echo "RESULT=none"
  exit 0
fi
if [ "$applies" = 0 ] || [ "$semantics_changed" = 1 ]; then
  echo "RESULT=conflict"
  exit 3
fi

cat <<EOF
RESULT=new

同步步骤：
  1. 更新 upstream.env：
       UPSTREAM_TAG=$latest
       UPSTREAM_TARBALL_URL=https://codeload.github.com/$UPSTREAM_REPO/tar.gz/refs/tags/$latest
       UPSTREAM_TARBALL_SHA256=$(sha256sum "$tarball" | cut -d' ' -f1)
  2. sh scripts/verify-patch.sh           # 在新版本文件上跑关闭语义用例
  3. 用新版本重新出包，见 docs/BUILD.md
EOF
exit 2
