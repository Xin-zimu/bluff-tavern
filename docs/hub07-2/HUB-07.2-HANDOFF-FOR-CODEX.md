# HUB-07.2 → HUB-07.1 交接（Codex）

**结论**：本次资源改造**不要求 Codex 修改任何配置**。46 条图片 URL 仅扩展名由 `.png` 变为 `.webp`，目录与基名不变；
现有 Service Worker（运行时 cache-first，无预缓存清单）、Nginx 缓存正则（按目录前缀）、CSP（`img-src 'self'`）、
`mime.types`（已含 `image/webp`）均天然覆盖。**唯一需要确认的是：若 HUB-07.1 引入"缓存清单生成"，清单必须从新构建产物重新生成，不能沿用旧的 `.png` 列表。**

## 1. 变更总览

| 项 | 值 |
| --- | --- |
| 新增 URL | 46 条（`.webp`） |
| 废弃 URL | 46 条（`.png`，文件已从 `public/` 迁出，不再随包发布） |
| 保留 URL（未变） | `index.html`、`manifest.webmanifest`、`sw.js`、`icons/app-icon.svg`、`assets/index-*.js|css`（哈希由 Vite 重算） |
| 图片总体积 | 89,826.1 KiB → 2,265.1 KiB（39.7×） |
| 原 PNG 存放 | `assets/published-png/`（仓库内保留，不入构建产物；见其 README 的恢复方式） |
| 映射与哈希 | `docs/hub07-2/asset-map.csv`（含 png_sha256 / webp_sha256，便于逐张核对） |

## 2. 完整 URL 差异清单

> 旧 URL 一律加 `/assets/` 前缀；下表省略公共前缀以节省篇幅。

| # | 旧 URL（已废弃） | 新 URL（当前） | 类别 | 旧体积 | 新体积 | 倍数 |
|---|---|---|---|---|---|---|
| 1 | `backgrounds/bg_01_tavern_v1.png` | `backgrounds/bg_01_tavern_v1.webp` | background | 1481 KiB | 92.8 KiB | 16× |
| 2 | `backgrounds/bg_lobby.png` | `backgrounds/bg_lobby.webp` | background | 1459 KiB | 84.8 KiB | 17.2× |
| 3 | `backgrounds/bg_victory.png` | `backgrounds/bg_victory.webp` | background | 1591 KiB | 112.6 KiB | 14.1× |
| 4 | `cards/card_back.png` | `cards/card_back.webp` | card | 2695 KiB | 40.9 KiB | 65.9× |
| 5 | `cards/joker.png` | `cards/joker.webp` | card | 3282 KiB | 45.8 KiB | 71.6× |
| 6 | `characters/bear/eliminated.png` | `characters/bear/eliminated.webp` | char_eliminated | 2771 KiB | 29.8 KiB | 92.9× |
| 7 | `characters/bear/idle.png` | `characters/bear/idle.webp` | char_idle | 2635 KiB | 42.8 KiB | 61.6× |
| 8 | `characters/bear/victory.png` | `characters/bear/victory.webp` | char_victory | 2602 KiB | 90.5 KiB | 28.8× |
| 9 | `characters/cat/eliminated.png` | `characters/cat/eliminated.webp` | char_eliminated | 1889 KiB | 24.6 KiB | 76.8× |
| 10 | `characters/cat/idle.png` | `characters/cat/idle.webp` | char_idle | 1871 KiB | 35.4 KiB | 52.8× |
| 11 | `characters/cat/victory.png` | `characters/cat/victory.webp` | char_victory | 2070 KiB | 77.6 KiB | 26.7× |
| 12 | `characters/fox/eliminated.png` | `characters/fox/eliminated.webp` | char_eliminated | 1718 KiB | 25.1 KiB | 68.5× |
| 13 | `characters/fox/idle.png` | `characters/fox/idle.webp` | char_idle | 1802 KiB | 36.1 KiB | 50× |
| 14 | `characters/fox/victory.png` | `characters/fox/victory.webp` | char_victory | 2155 KiB | 83.9 KiB | 25.7× |
| 15 | `characters/frog/eliminated.png` | `characters/frog/eliminated.webp` | char_eliminated | 2399 KiB | 28.1 KiB | 85.3× |
| 16 | `characters/frog/idle.png` | `characters/frog/idle.webp` | char_idle | 2496 KiB | 43.0 KiB | 58× |
| 17 | `characters/frog/victory.png` | `characters/frog/victory.webp` | char_victory | 2595 KiB | 96.8 KiB | 26.8× |
| 18 | `characters/panda/eliminated.png` | `characters/panda/eliminated.webp` | char_eliminated | 2154 KiB | 24.2 KiB | 89.2× |
| 19 | `characters/panda/idle.png` | `characters/panda/idle.webp` | char_idle | 2121 KiB | 33.7 KiB | 62.9× |
| 20 | `characters/panda/victory.png` | `characters/panda/victory.webp` | char_victory | 2516 KiB | 79.6 KiB | 31.6× |
| 21 | `characters/rabbit/eliminated.png` | `characters/rabbit/eliminated.webp` | char_eliminated | 2101 KiB | 28.5 KiB | 73.7× |
| 22 | `characters/rabbit/idle.png` | `characters/rabbit/idle.webp` | char_idle | 1698 KiB | 33.3 KiB | 51× |
| 23 | `characters/rabbit/victory.png` | `characters/rabbit/victory.webp` | char_victory | 1879 KiB | 69.0 KiB | 27.3× |
| 24 | `characters/raccoon/eliminated.png` | `characters/raccoon/eliminated.webp` | char_eliminated | 2151 KiB | 32.9 KiB | 65.4× |
| 25 | `characters/raccoon/idle.png` | `characters/raccoon/idle.webp` | char_idle | 2013 KiB | 37.1 KiB | 54.2× |
| 26 | `characters/raccoon/victory.png` | `characters/raccoon/victory.webp` | char_victory | 2225 KiB | 87.8 KiB | 25.3× |
| 27 | `characters/wolf/eliminated.png` | `characters/wolf/eliminated.webp` | char_eliminated | 1964 KiB | 34.6 KiB | 56.8× |
| 28 | `characters/wolf/idle.png` | `characters/wolf/idle.webp` | char_idle | 1952 KiB | 36.0 KiB | 54.2× |
| 29 | `characters/wolf/victory.png` | `characters/wolf/victory.webp` | char_victory | 1925 KiB | 83.9 KiB | 22.9× |
| 30 | `cinematics/muzzle_flash_smoke_v1.png` | `cinematics/muzzle_flash_smoke_v1.webp` | cinematic | 1544 KiB | 28.0 KiB | 55.1× |
| 31 | `cinematics/revolver_side_v1.png` | `cinematics/revolver_side_v1.webp` | cinematic | 1119 KiB | 89.5 KiB | 12.5× |
| 32 | `effects/challenge_burst.png` | `effects/challenge_burst.webp` | effect | 2021 KiB | 73.6 KiB | 27.5× |
| 33 | `effects/victory_particles.png` | `effects/victory_particles.webp` | effect | 2062 KiB | 117.2 KiB | 17.6× |
| 34 | `items/pocket_watch.png` | `items/pocket_watch.webp` | item | 1721 KiB | 18.9 KiB | 91.2× |
| 35 | `items/spyglass.png` | `items/spyglass.webp` | item | 1837 KiB | 9.8 KiB | 188.1× |
| 36 | `items/swap_glove.png` | `items/swap_glove.webp` | item | 1563 KiB | 13.9 KiB | 112.8× |
| 37 | `items/wax_seal.png` | `items/wax_seal.webp` | item | 1309 KiB | 12.5 KiB | 104.8× |
| 38 | `items/wooden_mug.png` | `items/wooden_mug.webp` | item | 1855 KiB | 16.2 KiB | 114.4× |
| 39 | `textures/dark_walnut_table.png` | `textures/dark_walnut_table.webp` | texture | 2000 KiB | 58.3 KiB | 34.3× |
| 40 | `ui/challenge_button_plate.png` | `ui/challenge_button_plate.webp` | ui | 1581 KiB | 44.8 KiB | 35.3× |
| 41 | `ui/game_emblem.png` | `ui/game_emblem.webp` | ui | 875 KiB | 29.5 KiB | 29.7× |
| 42 | `ui/play_button_plate.png` | `ui/play_button_plate.webp` | ui | 1955 KiB | 54.7 KiB | 35.8× |
| 43 | `ui/portrait_frame_active.png` | `ui/portrait_frame_active.webp` | ui | 1505 KiB | 30.4 KiB | 49.5× |
| 44 | `ui/portrait_frame_eliminated.png` | `ui/portrait_frame_eliminated.webp` | ui | 1625 KiB | 29.1 KiB | 55.8× |
| 45 | `ui/portrait_frame_final.png` | `ui/portrait_frame_final.webp` | ui | 1182 KiB | 21.4 KiB | 55.3× |
| 46 | `ui/room_code_plaque.png` | `ui/room_code_plaque.webp` | ui | 1862 KiB | 46.3 KiB | 40.2× |

## 3. 对 HUB-07.1 各责任面的影响

| HUB-07.1 责任项 | 是否受影响 | 说明 |
| --- | --- | --- |
| Service Worker 实现（`sw.js`） | 否 | 无预缓存清单，`APP_SHELL='/'`；`.webp` 走运行时 cache-first 自然入缓存 |
| SW 注册与更新逻辑（`main.tsx`） | 否 | 未改 |
| 缓存清单生成 | **可能受影响** | 若清单是静态枚举，需改为扫描构建产物或加 `*.webp`；若为运行时缓存，无需改动 |
| 公开资源白名单 | 否 | 白名单按前缀 `/assets/` 或目录匹配；如为逐文件名单则需替换扩展名 |
| Basic Auth | 否 | 与文件类型无关 |
| Nginx 缓存策略 | 否 | `~^/assets/(cards|characters|ui)/` 按目录前缀匹配，与扩展名无关 |
| Cloudflare 规则 | 否 | 现有规则按路径/扩展名，`.webp` 不属于被排除的类型；如后续为图片开启边缘缓存，注意 WebP 的 `Vary: Accept-Encoding` 无需特殊处理 |
| CSP | 否 | `img-src 'self' data: blob:`，不区分扩展名 |
| 生产部署配置 | 否 | 仍是一次 `dist` 整体替换 |

## 4. 集成步骤（建议顺序）

1. 拉取 `feature/hub07-2-tavern-performance`，与 HUB-07.1 最新安全提交合并到集成分支；
2. `pnpm install --frozen-lockfile && pnpm build`，确认 `dist` 内 46 个 `.webp` 且无 `.png`；
3. 跑 `node tools/hub07-2/asset-gate.mjs --root=apps/web/dist --base=http://127.0.0.1:<port>`（G1/G2 门禁）；
4. 如存在缓存清单，重新生成并核对 46 条新 URL 全部在内；
5. 整体替换 `dist`，`systemctl restart` 后按 `HUB-07.2-REGRESSION-REPORT.md` 的用例复验；
6. 确认 `/assets/**.webp` 的 `Cache-Control` 符合 HUB-07.1 的最终策略（当前线上为全站 `private, no-store`）。

## 5. 不得做的事（延续原约束）

- 不得为改善性能重新启用受保护资源的共享缓存；
- 不得把 Basic Auth 保护范围缩小到"仅 HTML"；
- 不得在 SW 中预缓存受保护资源（会绕过认证语义）。

## 6. 回滚

| 场景 | 操作 |
| --- | --- |
| 图片显示异常 | 回滚到上一版 `dist` 目录（本改造纯静态，无状态迁移） |
| 需恢复 PNG | `git checkout <上一提交> -- apps/web/public/assets` 后重新构建，或按 `assets/published-png/README.md` 逐张迁回 |
| 仅单个资源出问题 | 从 `assets/published-png/` 取回该文件放回 `public/assets/`，并临时改回该处引用（不建议，优先整体回滚） |
