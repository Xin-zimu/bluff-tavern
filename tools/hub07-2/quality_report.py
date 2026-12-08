"""HUB-07.2 画质评估：同一目标像素下比较 PNG / WebP / AVIF 的编码损失。

参考图 = probe 阶段由 sharp 重采样到目标尺寸后写出的 original-<w>x<h>.png，
与最终随包发布的像素完全一致；因此差异只反映编码损失，不掺杂重采样差异。

指标：PSNR(RGB)、SSIM(灰度, 11x11 窗, 分块计算以控制内存)、p95 单像素最大通道误差、
      透明边缘 MAE（alpha 2..253 的像素）、alpha 通道 MAE。

用法：python tools/hub07-2/quality_report.py --out .hub072-tools/out
"""

import argparse
import json
import math
import os
import glob

import numpy as np
from PIL import Image

SAMPLES = [
    'assets/characters/wolf/idle.png',
    'assets/characters/cat/victory.png',
    'assets/cards/joker.png',
    'assets/backgrounds/bg_01_tavern_v1.png',
    'assets/ui/room_code_plaque.png',
    'assets/items/spyglass.png',
]
VARIANTS = ['webp-q90', 'webp-q80', 'webp-q75', 'webp-q70', 'avif-q60', 'avif-q50', 'avif-q40']


def load_rgba(path):
    return np.array(Image.open(path).convert('RGBA'), dtype=np.float64)


def ssim_tiled(a, b, k=11, tile=192):
    from numpy.lib.stride_tricks import sliding_window_view
    ga = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
    gb = 0.299 * b[..., 0] + 0.587 * b[..., 1] + 0.114 * b[..., 2]
    C1, C2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    h, w = ga.shape
    if h < k or w < k:
        return float('nan')
    total, count = 0.0, 0
    step = tile - k + 1
    for y in range(0, max(1, h - k + 1), step):
        for x in range(0, max(1, w - k + 1), step):
            ya, yb = y, min(h, y + tile)
            xa, xb = x, min(w, x + tile)
            sa, sb = ga[ya:yb, xa:xb], gb[ya:yb, xa:xb]
            if sa.shape[0] < k or sa.shape[1] < k:
                continue
            ua = sliding_window_view(sa, (k, k)).mean(axis=(-1, -2))
            ub = sliding_window_view(sb, (k, k)).mean(axis=(-1, -2))
            saa = sliding_window_view(sa * sa, (k, k)).mean(axis=(-1, -2)) - ua * ua
            sbb = sliding_window_view(sb * sb, (k, k)).mean(axis=(-1, -2)) - ub * ub
            sab = sliding_window_view(sa * sb, (k, k)).mean(axis=(-1, -2)) - ua * ub
            total += float((((2 * ua * ub + C1) * (2 * sab + C2)) / ((ua * ua + ub * ub + C1) * (saa + sbb + C2))).sum())
            count += ua.size
    return total / max(1, count)


BG = np.array([35.0, 23.0, 19.0])  # 酒馆底色 #231713：透明素材真实合成背景


def composite(rgba):
    a = rgba[..., 3:4] / 255.0
    return rgba[..., :3] * a + BG * (1 - a)


def metrics(ref, test):
    # 透明素材的 RGB 在 alpha=0 处无意义（WebP 会丢弃），因此按真实合成背景比较感知差异
    ref_c, test_c = composite(ref), composite(test)
    mse = float(np.mean((ref_c - test_c) ** 2))
    psnr = 99.0 if mse == 0 else 10 * math.log10((255.0 ** 2) / mse)
    diff = np.abs(ref_c - test_c).max(axis=2)
    alpha_r, alpha_t = ref[..., 3], test[..., 3]
    edge = (alpha_r > 2) & (alpha_r < 253)
    visible = alpha_r > 8
    stacked = np.concatenate([np.dstack([ref_c, np.full(ref_c.shape[:2], 255.0)]), np.zeros_like(ref_c[..., :1])], axis=-1)
    return {
        'psnr': round(psnr, 2),
        'ssim': round(ssim_tiled(np.dstack([ref_c, np.full(ref_c.shape[:2], 255.0)]), np.dstack([test_c, np.full(test_c.shape[:2], 255.0)])), 4),
        'p95_maxerr': round(float(np.percentile(diff, 95)), 2),
        'maxerr': round(float(diff.max()), 1),
        'edge_mae': round(float(np.mean(np.abs(ref_c[edge] - test_c[edge]))), 2) if edge.any() else 0.0,
        'visible_mae': round(float(np.mean(np.abs(ref_c[visible] - test_c[visible]))), 2) if visible.any() else 0.0,
        'alpha_mae': round(float(np.mean(np.abs(alpha_r - alpha_t))), 3),
        'edge_pixels': int(edge.sum()),
    }


def sheet(files, out_path, zoom=2, max_w=520):
    imgs = [Image.open(p).convert('RGBA') for p in files]
    w0, h0 = imgs[0].size
    if w0 > max_w:
        zoom = max(1, int(max_w / w0))
    imgs = [im.resize((im.width * zoom, im.height * zoom), Image.NEAREST) for im in imgs]
    pad = 8
    W = sum(im.width for im in imgs) + pad * (len(imgs) + 1)
    H = max(im.height for im in imgs) + pad * 2
    canvas = Image.new('RGBA', (W, H), (22, 16, 14, 255))
    x = pad
    for im in imgs:
        canvas.alpha_composite(im, (x, pad))
        x += im.width + pad
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.convert('RGB').save(out_path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='.hub072-tools/out')
    args = ap.parse_args()
    rows = []
    for rel in SAMPLES:
        stem = os.path.join(args.out, 'samples', rel.replace('assets/', '').replace('.png', ''))
        ref_files = glob.glob(os.path.join(stem, 'original-*.png'))
        if not ref_files:
            print('missing ref', stem)
            continue
        ref_path = ref_files[0]
        ref = load_rgba(ref_path)
        entry = {'asset': rel, 'ref': os.path.basename(ref_path), 'target': f'{ref.shape[1]}x{ref.shape[0]}', 'variants': []}
        present = []
        for tag in VARIANTS:
            p = os.path.join(stem, tag + '.' + ('webp' if tag.startswith('webp') else 'avif'))
            if not os.path.exists(p):
                continue
            m = metrics(ref, load_rgba(p))
            m.update({'tag': tag, 'bytes': os.path.getsize(p)})
            entry['variants'].append(m)
            present.append(p)
        rows.append(entry)
        # 样张：参考 PNG ｜ WebP q80 ｜ AVIF q50（并排在 2x 最近邻放大下易于观察边缘）
        picks = [ref_path] + [p for p in present if p.endswith(('webp-q80.webp', 'avif-q50.avif'))]
        sheet(picks, os.path.join(args.out, 'quality', rel.replace('assets/', '').replace('.png', '-sheet.png')))

    os.makedirs(os.path.join(args.out, 'quality'), exist_ok=True)
    with open(os.path.join(args.out, 'quality-metrics.json'), 'w', encoding='utf-8') as fh:
        json.dump(rows, fh, ensure_ascii=False, indent=1)
    print(f"{'asset':<42s} {'variant':<11s} {'KiB':>6s} {'PSNR':>6s} {'SSIM':>7s} {'p95':>5s} {'edgeMAE':>7s} {'visMAE':>6s}")
    for r in rows:
        for v in r['variants']:
            print(f"{r['asset']:<42s} {v['tag']:<11s} {v['bytes']/1024:6.1f} {v['psnr']:6.2f} {v['ssim']:7.4f} {v['p95_maxerr']:5.1f} {v['edge_mae']:7.2f} {v['visible_mae']:6.2f}")


if __name__ == '__main__':
    main()
