# HUB-07.2 × HUB-07.1 边界与集成交接

**目的**：HUB-07.2（资源与加载性能）会改变前端静态资源的**文件扩展名与体积**，但不触碰认证、缓存策略、Service Worker 实现。本文列出全部变更面，供 HUB-07.1（Codex）评估是否需要同步调整。

**结论先行**：**HUB-07.2 不要求 Codex 改动任何文件**。资源路径从 `.png` 变为 `.webp`，而现有 Service Worker、Nginx 缓存正则、CSP 均已按目录/扩展名通配，天然覆盖。唯一需要 Codex 确认的是：若后续引入"缓存清单生成"（HUB-07.1 正在做的方向），清单必须从构建产物重新生成，不能沿用旧的 `.png` 列表。

---

## 1. 所有权划分（本轮遵守情况）

| 归属 | 范围 | HUB-07.2 是否触碰 |
| --- | --- | --- |
| **HUB-07.1（Codex）** | `apps/web/public/sw.js`、`src/main.tsx` 中的 SW 注册逻辑、缓存清单生成、公开资源白名单、Basic Auth、`/etc/nginx/*`、Cloudflare 规则、生产部署脚本 | **未触碰** |
| **HUB-07.2（本轮）** | `apps/web/public/assets/**` 的图片本体与引用、`src/art.ts`、`src/styles.css`、`src/screens/*.tsx` 中的 `<img>`、`index.html` 的 preload、性能测量工具 | 本轮仅**实验副本**（`dist` 的复制品），源码未改 |

本轮所有实验都在 `feature/hub07-2-tavern-performance` 分支的 `tools/hub07-2/` 与仓库外 `.hub072-tools/` 完成，生产目录 `/srv/bluff-tavern` 一字未改。

---

## 2. 资源路径变更映射

实施阶段的变更遵循"**同目录、同基名、仅换扩展名**"原则，共 46 条：

| 目录 | 变更 |
| --- | --- |
| `assets/characters/{wolf,fox,bear,rabbit,cat,raccoon,frog,panda}/{idle,eliminated,victory}.png` | → `.webp`（24 条） |
| `assets/items/{spyglass,swap_glove,wax_seal,wooden_mug,pocket_watch}.png` | → `.webp`（5 条） |
| `assets/ui/{game_emblem,room_code_plaque,play_button_plate,challenge_button_plate,portrait_frame_final,portrait_frame_active,portrait_frame_eliminated}.png` | → `.webp`（7 条） |
| `assets/cards/{card_back,joker}.png` | → `.webp`（2 条） |
| `assets/backgrounds/{bg_01_tavern_v1,bg_lobby,bg_victory}.png` | → `.webp`（3 条） |
| `assets/effects/{challenge_burst,victory_particles}.png` | → `.webp`（2 条） |
| `assets/cinematics/{revolver_side_v1,muzzle_flash_smoke_v1}.png` | → `.webp`（2 条） |
| `assets/textures/dark_walnut_table.png` | → `.webp`（1 条） |

**目录结构与文件名不变**，因此：

- Nginx 缓存规则 `~^/assets/(cards|characters|ui)/` 仍然命中（按目录前缀匹配，与扩展名无关）；
- `~^/assets/index-[A-Za-z0-9_-]+\.(js|css)$` 不受影响；
- CSP `img-src 'self'` 不区分扩展名；
- `image/webp` 属 Nginx 默认 `mime.types`（`webp webp;`），无需新增类型；
- gzip 配置无需调整（WebP 已是压缩格式，`gzip_types` 未包含图片）。

---

## 3. Service Worker 影响评估

现状（`apps/web/public/sw.js`）：

- `APP_SHELL = '/'`，install 时只预缓存首页 HTML；
- fetch 事件对**所有同源 GET** 采用 cache-first，命中后写回 `bluff-tavern-v7.2.0-party-expansion` 缓存；
- 不做预缓存清单，**没有 `.png` 显式列表**。

因此 `.png → .webp` 对本 SW **无逻辑影响**：

1. 首次访问后，新路径 `.webp` 会自然进入运行时缓存；
2. 旧版本客户端缓存里残留的 `.png` 条目不会被请求，属于无害垃圾；若 HUB-07.1 改动 `CACHE` 常量版本号，activate 阶段会整体清理；
3. **不需要**改 `sw.js`。

需要 Codex 关注的唯一情形：**如果 HUB-07.1 的缓存清单生成逻辑是从源码/产物列表静态枚举（而非运行时 cache-first）**，那么清单必须改为读取构建产物目录，或加入 `*.webp` 通配。请以 HUB-07.1 的实际实现为准。

---

## 4. 缓存策略观察（供 HUB-07.1 参考，本轮不改）

实测 `https://tavern.xins.dev/` 当前响应头（2026-12-08 20:30 复查）：

| 资源 | `Cache-Control` | `cf-cache-status` |
| --- | --- | --- |
| `/`（HTML） | `private, no-store` | DYNAMIC |
| `/assets/index-*.js` | `private, no-store` | DYNAMIC |
| `/assets/index-*.css` | `private, no-store` | DYNAMIC |
| `/assets/characters/wolf/idle.png` | `private, no-store` | DYNAMIC |
| `/assets/backgrounds/bg_01_tavern_v1.png` | `private, no-store` | DYNAMIC |
| `/sw.js` | `no-cache` | BYPASS |

三点事实：

1. **线上 Nginx 配置与仓库模板不一致。** `/etc/nginx/sites-available/tavern.xins.dev` 中缺少仓库模板 `deploy/games/tavern/tavern.xins.dev.conf` 里的 `map $uri $tavern_cache_control` 块，改为整站 `add_header Cache-Control "private, no-store" always;`（第 55 行）。结果是**按路径分级的缓存策略实际未生效**。
2. **图片完全没有走 Cloudflare 缓存**，每次冷加载的 21 MB 都回源到泰国机房。此前报告"依赖边缘缓存"的判断与实测不符。
3. **该文件在本轮审计期间（2026-12-08 19:29）被 HUB-07.1 一侧修改**：哈希文件名 JS/CSS 原本可从边缘命中（`immutable` + `HIT`），现在同样改为 `private, no-store` + `DYNAMIC`，即整站统一不缓存。本轮审计未修改该文件，此处仅记录观察结果，供 HUB-07.1 确认是否为预期收紧。

第 3 点对 HUB-07.2 的含义：**"每次访问都全额回源"从只针对图片，变成了针对全部静态资源**（含 344 KB 的 JS/CSS）。这进一步放大了把 21 MB 降到 0.38 MB 的收益；反之，若不做体积优化，收紧缓存策略会让冷启动成本变得更高。

> 这些都属于 **HUB-07.1 的 Nginx/Cloudflare 范围**，本轮不改。若 HUB-07.1 后续为图片恢复 `public, max-age=604800`，冷启动之后的所有访问都会命中边缘，本优化收益进一步放大；受 Basic Auth 保护的响应需显式 Cache Rule/`Cache Everything` 才能进边缘，这属于安全策略权衡，由 HUB-07.1 决定。

---

## 5. 部署交接产物

实施阶段需要 Codex 配合的动作（按优先级）：

| # | 动作 | 责任 | 是否阻塞 |
| --- | --- | --- | --- |
| 1 | 确认 `apps/web/public/assets/**` 由 HUB-07.2 变更后，`dist` 重新构建并整体替换 | Codex（部署） | 否 |
| 2 | 若存在静态缓存清单，从新 `dist` 重新生成 | Codex | 是（若清单存在） |
| 3 | 确认 `/assets/**` 的 `Cache-Control` 与 Cloudflare 规则对 `.webp` 生效（大概率已生效） | Codex | 否 |
| 4 | 生产替换后执行一次 `/healthz` + 冒烟（大厅/开局/刷新） | Codex | 否 |
| 5 | 旧 `.png` 是否保留：建议**保留一个版本周期**（体积代价 87 MB 磁盘），或直接从 `dist` 移除（回滚靠 Git + 上一发布目录） | Codex 决策 | 否 |

**回滚**：资源为纯静态，回滚等于把上一个 `dist` 目录换回（或 `git revert` + 重新构建）。无运行时状态依赖，无数据库迁移。

---

## 6. 明确不做的事

- 不新增 Service Worker 预缓存清单（属于 HUB-07.1 的设计权）；
- 不修改 `sw.js`、`main.tsx` 的注册流程、`CACHE` 版本号；
- 不修改 Nginx、Cloudflare、证书、Basic Auth；
- 不引入 CDN、图片处理服务或第三方域名（保持"零第三方请求"）；
- 不改 WebSocket 协议、服务端房间逻辑、游戏规则。
