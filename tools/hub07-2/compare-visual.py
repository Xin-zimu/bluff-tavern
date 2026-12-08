"""HUB-07.2 视觉对比：改造前/后同场景截图对比 + 局部锐度指标。

用途：
1. 生成 before|after 并排图（整页 + 1:1 局部），供人工复核；
2. 用梯度能量（Sobel 均值）比较局部锐度，判"最大实际显示尺寸下是否糊"；
3. 用 SSIM/PSNR 记录整页差异（**注意**：房间码、昵称、手牌每局随机，整页 SSIM 只作参考）。

用法：python tools/hub07-2/compare-visual.py
"""
import glob
import json
import os

import numpy as np
from PIL import Image

BEFORE = 'docs/hub07-2/evidence/visual/before'
AFTER = 'docs/hub07-2/evidence/visual/after'
OUT = 'docs/hub07-2/evidence/visual/compare'

# 每场景的 1:1 复核区（CSS 像素，视口 1440x900）。
# 坐标是按实际截图量出来的，不是估的；只覆盖"静态可复现"的场景，
# 游戏内过场（06–09）每帧都在变，前后不是同一画面，不做像素级锐度结论。
CROPS = {
    # 只取"纯美术、且两侧内容稳定"的区域：房间码/手牌/目标牌每局随机，不能进锐度统计
    '01-home': {'emblem': (445, 175, 590, 340), 'bg': (60, 600, 380, 850)},
    '02-lobby-host': {'avatars': (855, 315, 1275, 535), 'bg': (60, 600, 380, 850)},
    '03-lobby-guest': {'avatars': (855, 315, 1275, 535), 'bg': (60, 600, 380, 850)},
    '04-character': {'picker': (855, 310, 1280, 540)},
    '05-game-start': {'felt': (860, 320, 1180, 450)},
    '10-rematch': {'avatars': (855, 315, 1275, 535)},
}

# 动态场景：仅记录整页 SSIM 作参考，不出锐度比
DYNAMIC = {'06-play-cards', '07-challenge-result', '08-eliminated', '09-victory'}


def load(p):
    return np.array(Image.open(p).convert('RGB'), dtype=np.float64)


def ssim(a, b, k=11):
    from numpy.lib.stride_tricks import sliding_window_view
    ga = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
    gb = 0.299 * b[..., 0] + 0.587 * b[..., 1] + 0.114 * b[..., 2]
    C1, C2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    ua = sliding_window_view(ga, (k, k)).mean(axis=(-1, -2))
    ub = sliding_window_view(gb, (k, k)).mean(axis=(-1, -2))
    saa = sliding_window_view(ga * ga, (k, k)).mean(axis=(-1, -2)) - ua * ua
    sbb = sliding_window_view(gb * gb, (k, k)).mean(axis=(-1, -2)) - ub * ub
    sab = sliding_window_view(ga * gb, (k, k)).mean(axis=(-1, -2)) - ua * ub
    return float((((2 * ua * ub + C1) * (2 * sab + C2)) / ((ua * ua + ub * ub + C1) * (saa + sbb + C2))).mean())


def gradient_energy(a):
    g = a.mean(axis=2) if a.ndim == 3 else a
    gx = np.abs(np.diff(g, axis=1)).mean()
    gy = np.abs(np.diff(g, axis=0)).mean()
    return float((gx + gy) / 2)


def psnr(a, b):
    mse = float(np.mean((a - b) ** 2))
    return 99.0 if mse == 0 else 10 * np.log10(255.0 ** 2 / mse)


def pair_png(before_path, after_path, out_path, crop=None):
    bi = Image.open(before_path).convert('RGB')
    ai = Image.open(after_path).convert('RGB')
    if crop:
        bi, ai = bi.crop(crop), ai.crop(crop)
    if bi.size != ai.size:
        ai = ai.resize(bi.size)
    w, h = bi.size
    canvas = Image.new('RGB', (w * 2 + 12, h), (18, 13, 11))
    canvas.paste(bi, (0, 0))
    canvas.paste(ai, (w + 12, 0))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.save(out_path)


os.makedirs(OUT, exist_ok=True)
report = []
for bp in sorted(glob.glob(os.path.join(BEFORE, '*-dpr1.png'))):
    stem = os.path.basename(bp).replace('-dpr1.png', '')
    ap = os.path.join(AFTER, f'{stem}-dpr1.png')
    if not os.path.exists(ap):
        report.append({'scene': stem, 'status': 'missing-after'})
        continue
    if stem in DYNAMIC:
        # 动态过场：前后不是同一帧（随机手牌、过场时序、淘汰与结算同屏），
        # 任何 SSIM/锐度数字都会被误读成"画质退化"，所以只留并排图，不出数字。
        pair_png(bp, ap, os.path.join(OUT, f'{stem}-full.png'))
        report.append({'scene': stem, 'status': 'dynamic-skip', 'note': 'dynamic scene: 仅作渲染证据，不做像素级对比'})
        continue
    b, a = load(bp), load(ap)
    if b.shape != a.shape:
        report.append({'scene': stem, 'status': f'size-mismatch {b.shape} vs {a.shape}'})
        continue
    entry = {'scene': stem, 'status': 'ok', 'dpr1': {'ssim': round(ssim(b, a), 4), 'psnr': round(psnr(b, a), 2)}, 'crops': {}}
    pair_png(bp, ap, os.path.join(OUT, f'{stem}-full.png'))

    # DPR2 局部 1:1 复核
    b2p, a2p = os.path.join(BEFORE, f'{stem}-dpr2.png'), os.path.join(AFTER, f'{stem}-dpr2.png')
    if os.path.exists(b2p) and os.path.exists(a2p):
        b2, a2 = load(b2p), load(a2p)
        if b2.shape == a2.shape:
            entry['dpr2'] = {'ssim': round(ssim(b2, a2), 4), 'psnr': round(psnr(b2, a2), 2)}
        for name, (x0, y0, x1, y1) in CROPS.get(stem, {}).items():
            box = (x0 * 2, y0 * 2, x1 * 2, y1 * 2)
            bc = Image.open(b2p).convert('RGB').crop(box)
            ac = Image.open(a2p).convert('RGB').crop(box)
            if bc.size != ac.size:
                ac = ac.resize(bc.size)
            bn, an = np.array(bc, dtype=np.float64), np.array(ac, dtype=np.float64)
            entry['crops'][name] = {
                'gradient_before': round(gradient_energy(bn), 2),
                'gradient_after': round(gradient_energy(an), 2),
                'sharpness_ratio': round(gradient_energy(an) / max(1e-6, gradient_energy(bn)), 3),
                'ssim': round(ssim(bn, an), 4),
                'size': f'{bc.width}x{bc.height}',
            }
            pair_png(b2p, a2p, os.path.join(OUT, f'{stem}-{name}.png'), box)
    report.append(entry)

json.dump(report, open(os.path.join(OUT, 'compare.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

print(f"{'scene':<24} {'DPR1 SSIM':>9} {'DPR2 SSIM':>9} | 局部锐度比（after/before，1.0 为持平）")
for r in report:
    if r['status'] != 'ok':
        print(f"{r['scene']:<24} {r['status']}")
        continue
    crops = r.get('crops') or {}
    parts = '  '.join(f"{k}={v['sharpness_ratio']}" for k, v in crops.items())
    print(f"{r['scene']:<24} {r['dpr1']['ssim']:>9} {r.get('dpr2', {}).get('ssim', '-'):>9} | {parts}")
