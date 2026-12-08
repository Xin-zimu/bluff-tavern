# 已发布 PNG 原件（v7.2.0）

这里保存的是诡牌酒馆 **v7.2.0（`9e7f88b`）** 随包发布的 46 张 PNG 原件，逐字节保留，仅从
`apps/web/public/assets/` 迁出，以免它们继续进入前端构建产物。

- 迁出时间：2026-12-08（HUB-07.2 一期实施）
- 原始位置：`apps/web/public/assets/**/*.png`
- 现在位置：`assets/published-png/**/*.png`（目录结构完全一致，仅去掉 `assets/` 前缀）
- 用途：画质回归对照、`docs/hub07-2/asset-map.csv` 中 `png_sha256` 的校验源、回滚依据

## 恢复方式

```bash
# 任一文件恢复回发布目录（会重新进入构建产物）
git mv assets/published-png/characters/wolf/idle.png apps/web/public/assets/characters/wolf/idle.png

# 全量恢复（回到 v7.2.0 状态）
git checkout 9e7f88b -- apps/web/public/assets
```

## 重新生成 WebP

```bash
HUB072_SHARP=/path/to/node_modules/sharp \
  node tools/hub07-2/image-experiment.mjs --mode=ship \
  --src=assets/published-png --dest=apps/web/public/assets --map=docs/hub07-2/asset-map.csv
```

参数按类别固化在 `tools/hub07-2/image-experiment.mjs` 的 `SHIP` 表中；尺寸规则在同文件的 `SPEC` 表中。
`asset-map.csv` 记录每张图的旧 URL、新 URL、源像素、PNG 体积与 sha256、WebP 体积与 sha256、画质参数，可用于逐张核对。
