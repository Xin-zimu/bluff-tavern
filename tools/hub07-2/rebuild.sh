#!/usr/bin/env bash
# HUB-07.2 构建包装器：本机沙箱会拦截 vite 的 emptyDir（rmSync 批量删除），
# 因此构建前把旧 dist 移走而不是删除，构建后再把旧目录归档到 .hub072-tools/。
#
# usage: bash tools/hub07-2/rebuild.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

TS=$(date +%Y%m%d-%H%M%S)
if [ -d apps/web/dist ]; then
  mkdir -p .hub072-tools/build-history
  mv apps/web/dist ".hub072-tools/build-history/dist-$TS"
  echo "旧 dist 已归档：.hub072-tools/build-history/dist-$TS"
fi

export TMP="${TMP:-$PWD/.hub072-tools/tmp}"
export TEMP="$TMP"
mkdir -p "$TMP"
pnpm build

echo "--- 产物"
find apps/web/dist -type f | wc -l
du -sh apps/web/dist
ls -la apps/web/dist/assets/*.js apps/web/dist/assets/*.css
