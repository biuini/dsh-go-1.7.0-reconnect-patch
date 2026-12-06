#!/bin/sh
# 在隔离包里跑关闭语义用例，验证修补后的 classifyControlClose() 行为。
#
#   sh scripts/verify-patch.sh                # 校验仓库内 changed-files/
#   sh scripts/verify-patch.sh work/upstream-src   # 给该源码树打补丁后再校验
#
# 隔离包只依赖 package:test，不碰 dsh_remote 的其它依赖（sqlite3 构建钩子等）。
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
. "$HERE/upstream.env"

src=${1:-}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM

semantics="$HERE/changed-files/close_semantics.dart"
tests="$HERE/changed-files/control_close_test.dart"

if [ -n "$src" ]; then
  echo "对 $src 应用补丁后取文件"
  ( cd "$src" && patch -p1 -i "$HERE/$PATCH_FILE" )
  semantics="$src/$SEMANTICS_PATH"
  tests="$src/$TEST_PATH"
fi

mkdir -p "$tmp/lib/src/protocol" "$tmp/test"
cp "$semantics" "$tmp/lib/src/protocol/close_semantics.dart"
cp "$tests" "$tmp/test/control_close_test.dart"

cat > "$tmp/pubspec.yaml" <<'EOF'
name: dsh_remote
publish_to: none
environment:
  sdk: ^3.13.4
dev_dependencies:
  test: ^1.26.0
EOF

cd "$tmp"
dart pub get --offline >/dev/null 2>&1 || dart pub get >/dev/null
dart test test/control_close_test.dart
