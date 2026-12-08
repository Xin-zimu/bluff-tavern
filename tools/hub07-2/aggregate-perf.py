"""HUB-07.2 性能矩阵汇总：把 3 次重复压成中位数与波动范围。

输入：docs/hub07-2/evidence/perf/<side>-<profile>-<net>/run{1,2,3}.json
输出：docs/hub07-2/evidence/perf-summary.csv（明细）、控制台打印 Markdown 表
用法：python tools/hub07-2/aggregate-perf.py
"""
import glob
import json
import os
import statistics as st

ROOT = 'docs/hub07-2/evidence/perf'
METRICS = [
    ('origin_total_mb', lambda d: d['origin']['bytes'] / 1048576),
    ('lobby_delta_mb', lambda d: _delta(d, 'lobby') / 1048576),
    ('game_delta_mb', lambda d: _delta(d, 'game') / 1048576),
    ('resume_cold_delta_mb', lambda d: _delta(d, 'resumeCold') / 1048576),
    ('fcp_ms', lambda d: _m(d, 'home', 'fcp')),
    ('lcp_ms', lambda d: _m(d, 'home', 'lcp')),
    ('lcp_game_ms', lambda d: _m(d, 'game', 'lcp')),
    ('dcl_ms', lambda d: _m(d, 'home', 'dcl')),
    ('tbt_ms', lambda d: _m(d, 'game', 'tbt')),
    ('root_mounted_ms', lambda d: _m(d, 'home', 'rootMountedAt')),
    ('lobby_img_ready_ms', lambda d: d['states']['lobby'].get('imageReadyMs')),
    ('lobby_decode_ms', lambda d: d['states']['lobby'].get('decodeMs')),
    ('game_img_ready_ms', lambda d: d['states']['game'].get('imageReadyMs')),
    ('resume_cold_img_ready_ms', lambda d: d['states']['resumeCold'].get('imageReadyMs')),
    ('resume_cold_decode_ms', lambda d: d['states']['resumeCold'].get('decodeMs')),
    ('lobby_decoded_mb', lambda d: (d['states']['lobby']['metrics'].get('decodedBytesEstimate') or 0) / 1048576),
    ('heap_game_mb', lambda d: (d['states']['game']['perf'].get('JSHeapUsedSize') or 0) / 1048576),
]


def _delta(d, state):
    prev = None
    for k, v in d['states'].items():
        cur = v.get('originBytesAtSnapshot')
        if k == state:
            return (cur - prev) if (cur is not None and prev is not None) else 0
        prev = cur if cur is not None else prev
    return 0


def _m(d, state, key):
    return (d['states'].get(state, {}).get('metrics') or {}).get(key)


def summarize(values):
    vals = [v for v in values if isinstance(v, (int, float))]
    if not vals:
        return None
    return {'median': round(st.median(vals), 2), 'min': round(min(vals), 2), 'max': round(max(vals), 2), 'n': len(vals)}


rows = []
for run_dir in sorted(glob.glob(f'{ROOT}/*/')):
    files = sorted(glob.glob(os.path.join(run_dir, 'run*.json')))
    if not files:
        continue
    name = os.path.basename(os.path.normpath(run_dir))
    side, profile, net = name.split('-', 2)
    docs = [json.load(open(f, encoding='utf-8')) for f in files]
    entry = {'group': name, 'side': side, 'profile': profile, 'net': net, 'repeats': len(docs)}
    for key, fn in METRICS:
        try:
            entry[key] = summarize([fn(d) for d in docs if 'error' not in d])
        except Exception as exc:  # noqa: BLE001
            entry[key] = {'error': str(exc)[:80]}
    rows.append(entry)

os.makedirs(ROOT, exist_ok=True)
import csv
with open(os.path.join(ROOT, 'perf-summary.csv'), 'w', newline='', encoding='utf-8-sig') as fh:
    fieldnames = ['group', 'side', 'profile', 'net', 'repeats'] + [k for k, _ in METRICS]
    writer = csv.writer(fh)
    writer.writerow(fieldnames)
    for r in rows:
        line = [r['group'], r['side'], r['profile'], r['net'], r['repeats']]
        for k, _ in METRICS:
            v = r.get(k)
            line.append('' if not v else f"{v['median']}")
        writer.writerow(line)

json.dump(rows, open(os.path.join(ROOT, 'perf-summary.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


def med(r, key):
    v = r.get(key) or {}
    return v.get('median')


def rng(r, key):
    v = r.get(key) or {}
    if not v or 'min' not in v:
        return ''
    return f"{v['min']}–{v['max']}"


print('| 组 | 会话出网 MB | 大厅增量 MB | 对局增量 MB | LCP ms | 对局 TBT ms | 冷刷新图片就绪 ms | 大厅解码内存 MB |')
print('|---|---|---|---|---|---|---|---|')
for r in rows:
    print(f"| {r['group']} | {med(r,'origin_total_mb')} | {med(r,'lobby_delta_mb')} | {med(r,'game_delta_mb')} | {med(r,'lcp_ms')} | {med(r,'tbt_ms')} | {med(r,'resume_cold_img_ready_ms')} | {med(r,'lobby_decoded_mb')} |")

print('\n波动范围（min–max，n=3）')
print('| 组 | LCP | 冷刷新图片就绪 | 会话出网 |')
print('|---|---|---|---|')
for r in rows:
    print(f"| {r['group']} | {rng(r,'lcp_ms')} | {rng(r,'resume_cold_img_ready_ms')} | {rng(r,'origin_total_mb')} |")
