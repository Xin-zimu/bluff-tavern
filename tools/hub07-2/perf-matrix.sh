#!/usr/bin/env bash
# HUB-07.2 性能矩阵：改造前/后 × 5 组设备与网络 × 3 次重复。
# 每次重复新建 Chrome profile（冷缓存），不使用 Cloudflare，本地同源复刻。
#
# usage: bash tools/hub07-2/perf-matrix.sh            # 默认 3 次重复
#        REPS=1 bash tools/hub07-2/perf-matrix.sh     # 快速验证
set -uo pipefail
cd "$(dirname "$0")/../.."

REPS=${REPS:-3}
OUT_ROOT=${OUT_ROOT:-docs/hub07-2/evidence/perf}
SIDES=${SIDES:-"before:3100 after:3200"}
COMBOS="desktop:fast laptop:fast mobile:fast desktop:slow mobile:slow"

mkdir -p "$OUT_ROOT"
echo "reps=$REPS out=$OUT_ROOT"

for side in $SIDES; do
  name=${side%%:*}
  port=${side##*:}
  for combo in $COMBOS; do
    prof=${combo%%:*}
    net=${combo##*:}
    for i in $(seq 1 "$REPS"); do
      printf '[%s] %s %s run%s ... ' "$(date +%H:%M:%S)" "$name" "$combo" "$i"
      node tools/hub07-2/baseline.mjs \
        --url="http://127.0.0.1:$port/" \
        --profile="$prof" --net="$net" \
        --tag="run$i" --shots=false \
        --out="$OUT_ROOT/$name-$prof-$net" >/tmp/hub072-run.log 2>&1
      status=$?
      if [ $status -ne 0 ]; then
        echo "FAILED($status)"
        tail -3 /tmp/hub072-run.log | sed 's/^/    /'
      else
        echo "ok"
      fi
      sleep 3
    done
  done
done
echo "MATRIX DONE"
