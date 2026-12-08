# HUB-07.2 · 诡牌酒馆资源与加载性能审计

**审计对象**：`https://tavern.xins.dev/`（`Xin-zimu/bluff-tavern` @ `9e7f88b`，`codex/v7.2-party-expansion`）
**审计范围**：源码与环境调查、性能基线、全量图片审计、压缩实验、方案设计（本轮不含实施与部署）
**审计时间**：2026-12-08（Asia/Shanghai）
**分支**：`feature/hub07-2-tavern-performance`（独立工作副本 `D:/Deepseek WorkSpace/vps/bluff-tavern-hub07-2`）

---

## 1. 结论摘要

**一句话**：诡牌酒馆的首屏 21.35 MB 里，**99% 是像素冗余**——46 张图全部是同一批 AI 生成的 1.57 MP 原图，从未按显示尺寸导出。仅"缩到实际显示尺寸 + 转 WebP"即可把首屏降到 0.38 MB、全站图片从 87.72 MiB 降到 1.92 MiB，且无需改动任何业务逻辑。

| 维度 | 基线 | 优化后（实测） | 变化 |
| --- | --- | --- | --- |
| 首屏（建房进大厅） | **21.35 MB** | **0.38 MB** | −98.2% |
| 全部图片 | **87.72 MiB** | **1.92 MiB** | −97.8% |
| 完整会话（2 客户端 × 8 状态） | 88.91 MB | 2.05 MB | −97.7% |
| LCP（1.6 Mbps/160 ms，桌面） | **10.04 s** | **2.04 s** | −79.6% |
| LCP（同上，手机仿真） | 9.97 s | 1.61 s | −83.8% |
| 对局中冷刷新，图片就绪 | **57.4 s** | **0.004 s** | −99.99% |
| 首屏图片解码内存 | **48.0 MB** | **3.4 MB** | −92.9% |
| 控制台错误 / 第三方请求 | 0 / 0 | 0 / 0 | 持平 |
| dist 总大小 | 89 MB / 53 文件 | 2.5 MB / 53 文件 | −97% |

**推荐路线**：一期只做"重采样 + WebP + 引用改写"（38 处），二期补"空闲预取 / 结算延迟"体验项，三期按需评估 AVIF。详见 `HUB-07.2-OPTIMIZATION-PLAN.md`。

**同时发现一项与既有认知不符的事实**：图片**当前完全没有走 Cloudflare 缓存**（`cf-cache-status: BYPASS`，源站对所有响应发 `Cache-Control: private, no-store`）。此前"依赖边缘缓存兜底"的判断不成立。该项属 HUB-07.1 范围，已写入交接文档。

---

## 2. 源码与环境调查

### 2.1 项目定位

| 项 | 事实 |
| --- | --- |
| 仓库 | `https://github.com/Xin-zimu/bluff-tavern.git`（与生产同源） |
| 分支 / 提交 | `codex/v7.2-party-expansion` @ `9e7f88b`（2026-09-20），工作区干净 |
| 生产目录 | `/srv/bluff-tavern`，前端 `apps/web/dist`（89 MB / 53 文件），服务端 `apps/server/dist/main.js` |
| 服务单元 | `bluff-tavern.service`，`127.0.0.1:3001`，`www-data` |
| 公网入口 | `tavern.xins.dev`（Nginx + 独立证书 + Basic Auth + 严格 CSP） |
| 游戏本体 | 在本仓库，**不在**门户仓库；门户仓库只有部署模板与验收脚本 |

### 2.2 技术栈与构建

| 层 | 事实 |
| --- | --- |
| 前端 | React 19.1 + TypeScript + Vite 7（`apps/web`），zustand 5 管状态，socket.io-client 4.8 |
| 构建 | pnpm workspace，`pnpm -r build`；产物 `index.html` + 1 个 hashed JS（292.15 kB / gzip 92.61 kB）+ 1 个 CSS（51.35 kB / gzip 11.10 kB） |
| 服务端 | Fastify 5 + Socket.IO 4.8，单进程、内存态房间、无数据库（与 HUB-06 报告一致，本轮未改） |
| PWA | `public/sw.js` 运行时 cache-first；`APP_SHELL='/'`，**无预缓存清单** |
| 外部依赖 | 无第三方字体/脚本/CDN，全部同源 |

**构建可复现性验证**：本机 `pnpm build` 产出的 `index-9TF-NsOn.js`（sha256 `c33c033b…f97a`）与 `index-CsHanTQk.css`（`6555ab0f…00e5`）**与生产逐字节相同**。这是本轮所有本地测量的可信基础。

### 2.3 图片资源组织

```
apps/web/public/assets/          46 张 PNG，87.72 MiB（随包发布）
  backgrounds/   3   cards/   2   characters/ 8×3   cinematics/ 2
  effects/       2   items/   5   textures/   1     ui/         7
assets/           209 MB 设计源目录（不发布）：含 emotes/props/icons/其他表情
```

引用方式：**同源绝对路径** `/assets/...`，38 处（21 处 JS/TSX + 17 处 CSS）。其中 `src/art.ts:31` 是运行时拼串 `` `/assets/characters/${id}/${mood}.png` ``，是唯一无法静态搜索覆盖的引用。

### 2.4 加载流程（与图片相关的部分）

- **首页**：`body` 与 `.app-shell` 的 CSS 背景（`bg_01_tavern_v1`）+ 徽记 `<img>`；
- **大厅**：`.app-shell--lobby` 覆盖背景 + 牌匾背景 + 8 张角色 idle `<img>` + 头像框伪元素 + 开始按钮底板；
- **对局**：座位头像（按 idle/eliminated/victory 切换）、牌背背景、桌面纹理平铺、道具图标、质疑特效、左轮过场；
- **结算**：`app-shell--victory` 背景 + 胜者立绘 + 粒子光环；
- **PWA**：`sw.js` 在 `load` 后注册，`install → skipWaiting`、`activate → clients.claim()`，**首次访问中途即接管页面**，此后所有图片走 cache-first。

### 2.5 环境结论

- 图片是唯一的体积来源（89 MB 中 87.72 MiB）；
- JS/CSS 已正确哈希、gzip 后仅 103 KB，**不是瓶颈**；
- 无第三方请求，不存在"外部资源拖慢"的可能；
- 服务端与协议与性能问题无关（房间状态包体为 KB 级）。

---

## 3. 性能瓶颈定位

### 3.1 根因：像素量与实际显示尺寸完全脱钩

46 张图的像素量**全部等于 1.57 MP**（1024×1536 或等面积）。这不是巧合，而是"AI 生成原图直接落盘为 PNG"的结果：既没缩放，也没转码。

| 素材 | 源像素 | 实际显示（CSS） | 线性冗余 |
| --- | --- | --- | --- |
| 角色 idle | 1240×1269 | 82 px 高（选角）/ 56 px（对局）/ 43 px（大厅） | **约 15–29×** |
| 道具图标 | 1536×1024 | 58×58 | **约 26×** |
| 按钮底板 | 2098×749 | 300×60（`background-size:100% 100%` 拉伸） | **约 7×** |
| 牌面 | 1024×1536 | 76×118 | **约 13×** |
| 背景 | 1672×941 | 全屏 cover | 约 1×（无冗余） |

### 3.2 首屏 21.35 MB 的构成

进入大厅阶段共 11 个请求，逐条计量（`evidence/baseline-desktop-fast/run.json` 的 `origin.entries`）：

| 资源 | 体积 | 占比 |
| --- | --- | --- |
| 8 × `characters/*/idle.png` | 16.20 MB | **75.9%** |
| `ui/play_button_plate.png` | 1.91 MB | 8.9% |
| `ui/room_code_plaque.png` | 1.82 MB | 8.5% |
| `backgrounds/bg_lobby.png` | 1.42 MB | 6.7% |
| 合计 | **21.35 MB** | 100% |

（JS/CSS/HTML/manifest 0.34 MB 在更早的首页阶段已完成，不计入这 21.35 MB。）

**8 张选角头像 = 首屏的 3/4。** 它们带 `loading="lazy"`，但 8 个按钮全部在首屏视口内，实测全部被请求（大厅阶段源站字节 +21.35 MB），懒加载未产生任何效果。

### 3.3 为什么"加 CDN / 调 Nginx"救不了

实测（2026-12-08，生产环境）：

| 资源 | `Cache-Control` | `cf-cache-status` |
| --- | --- | --- |
| `/`（HTML） | `private, no-store` | DYNAMIC |
| `/assets/index-*.js` | `private, no-store`（19:29 前为 `immutable` + HIT） | DYNAMIC |
| `/assets/characters/wolf/idle.png` | `private, no-store` | DYNAMIC |
| `/assets/backgrounds/bg_01_tavern_v1.png` | `private, no-store` | DYNAMIC |

- 线上 Nginx 的缓存分级 `map` 缺失（与仓库模板 `deploy/games/tavern/tavern.xins.dev.conf` 不一致），改为整站 `private, no-store`；
- 受 Basic Auth 保护的内容默认被 Cloudflare 判为不可公开缓存；
- 审计期间（19:29）该文件被 HUB-07.1 一侧收紧为"全站不缓存"，本轮未修改该文件。

因此**每一次冷加载都会把 21 MB 从泰国源站完整送出**，且此后的收紧使 JS/CSS（344 KB）也不再走边缘。这与 HUB-06 报告中"实际源站出网集中在首次回填"的结论相冲突——本次以响应头与 `cf-cache-status` 为准。该项归 HUB-07.1，本轮不改。

### 3.4 瓶颈归因排序

1. **像素冗余（占比 99%）** —— 可通过重采样消除，无需任何架构改动；
2. **格式冗余** —— PNG 存的是照片级内容，WebP 可再降 20–25×；
3. **缓存失效** —— CDN 未缓存图片，使上述体积每次全额付出（HUB-07.1）；
4. **渲染层** —— `backdrop-filter: blur(3px)`、多层 `drop-shadow`、8 个头像框合成造成 168–262 ms 长任务，与图片无关（本轮不处理）。

---

## 4. 实验与验证结果

### 4.1 压缩实验（同目标像素下）

| 素材 | 原始 | 目标 | PNG 重压 | WebP q90 | WebP q82 | AVIF q50 |
| --- | --- | --- | --- | --- | --- | --- |
| 狼 idle | 1.91 MiB | 336×344 | 198.0 KB | 36.0 KB | 26.3 KB | 14.0 KB |
| 猫 victory | 2.02 MiB | 512×560 | 501.2 KB | 89.6 KB | 65.9 KB | 30.3 KB |
| joker | 3.21 MiB | 330×495 | 351.2 KB | 51.3 KB | 30.1 KB | 14.5 KB |
| 酒馆背景 | 1.45 MiB | 1672×941（不缩放） | 1868.5 KB | 113.0 KB | 56.2 KB | 41.0 KB |
| 房间牌匾 | 1.82 MiB | 640×267 | 251.2 KB | 46.3 KB | 33.7 KB | 14.0 KB |
| 望远镜 | 1.79 MiB | 200×133 | 30.4 KB | 9.8 KB | 7.9 KB | 4.0 KB |

全量（46 张）转码实测：**WebP 1.92 MiB（45.8×）/ AVIF 0.83 MiB（106×）**。

### 4.2 A/B 对照（真实 Chrome，同源复刻，两版本并排）

| 场景 | 基线 | 变体 | 降幅 |
| --- | --- | --- | --- |
| 首屏（大厅）传输 | 21.35 MB | 0.38 MB | −98.2% |
| 进入对局传输 | 22.74 MB | 0.33 MB | −98.5% |
| 会话总量（desktop/fast） | 88.91 MB | 2.05 MB | −97.7% |
| LCP（desktop/slow） | 10.04 s | 2.04 s | −79.6% |
| LCP（mobile/slow） | 9.97 s | 1.61 s | −83.8% |
| 冷刷新图片就绪（desktop/slow） | 57.4 s | 0.004 s | −99.99% |
| 大厅解码内存 | 48.0 MB | 3.4 MB | −92.9% |
| 长任务（进对局） | 168 ms | 179 ms | 无明显改善（噪声） |

### 4.3 功能性验证

创建房间 → 6 位码加入 → 双方准备 → 开局 → 对局中刷新，两版本均通过；客机均收到对局状态；控制台错误 0；请求域名仅同源（`127.0.0.1`，等价生产单域）。

**关键功能改善**：基线在 1.6 Mbps 链路上，对局中冷刷新需要 57.4 s 才能把图片加载完，期间服务器已自动出牌（手牌 5→3 张、牌桌"已出 4 张"）；变体在 2 s 内回到完整牌桌且"已出 0 张"。这直接消除了 HUB-06 §5.4 记录的"刷新丢局"体感问题。

---

## 5. 推荐优化路线

| 期 | 内容 | 收益 | 成本 | 风险 |
| --- | --- | --- | --- | --- |
| **一期** | 46 张重采样 + WebP（按类 q88–q90）+ 38 处引用改写 + 首页背景 preload | 首屏 −98.2%，LCP −79.6% | 0.5–1 人日，零新依赖 | 低（漏改动态路径是唯一陷阱） |
| **二期** | 空闲预取大厅、准备后预取对局、结算延迟、轻量加载提示、`decoding=async` | 消除换屏白屏与开局空牌位 | 0.8 人日，+60–80 行 | 中低（弱网需 `saveData` 门控） |
| **三期（可选）** | 背景 AVIF + 角色 `<picture>`；移动端竖版背景裁切 | 图片再降约 40%（1.92→1.1 MiB） | 1.5 人日 + 17 处 CSS 双写 | 中（低端机解码 CPU、AVIF 兼容窗口） |

**不推荐**：换成图片 CDN、引入虚拟滚动/图片懒加载库、给 8 张头像加 `loading=lazy` 再做骨架屏——前两者违反"零第三方/零框架"约束，后者治不了根（图本身还是 2 MB）。

---

## 6. 预计资源体积下降比例

| 口径 | 基线 | 一期后 | 下降 |
| --- | --- | --- | --- |
| 首屏传输 | 21.35 MB | 0.38 MB | **98.2%** |
| 全部图片（磁盘） | 87.72 MiB | 1.92 MiB | **97.8%** |
| dist 总大小 | 89 MB | 2.5 MB | **97.2%** |
| 会话总传输 | 88.91 MB | 2.05 MB | **97.7%** |

预留保守空间：若按方案 §3 的画质参数（q88–q90）而非实验用的 q82 出图，图片总量约 **2.3 MiB**，首屏约 **0.45 MB**，下降比例仍为 97% 量级。

---

## 7. 视觉质量风险

| 项 | 观察 | 判定 |
| --- | --- | --- |
| 透明边缘 | `alpha_mae ≤ 1.2/255`，3× 放大无锯齿、无彩色镶边 | 可接受 |
| 角色细节 | q90 下 PSNR 34.9 / SSIM 0.9926；眼部高光在 3× 放大下略钝 | 可接受（实际显示 ≤82 px） |
| 卡牌文字/花纹 | joker 纹理颗粒略平，辨识度不受影响 | 可接受 |
| 背景暗部 | q82 暗部过渡略平，存在 banding 倾向 | **需用 q88**（方案已如此规定） |
| UI 金属饰边 | 无块状伪影，`drop-shadow` 未放大瑕疵 | 可接受 |
| 风格一致性 | 未改变构图、色调、透明度，仅重采样+编码 | 无变化 |

结论：**q88–q90 区间不构成"明显视觉退化"**；样板见 `evidence/quality/*-crop.png`（PNG / WebP / AVIF 三图并排）。

---

## 8. 对现有功能的潜在影响

| 影响面 | 评估 | 依据 |
| --- | --- | --- |
| 游戏逻辑 / 房间 / 协议 | **无影响** | 本轮只改静态资源 |
| 联机同步 | 无影响 | 实测创建/加入/准备/开局/刷新均通过 |
| PWA / Service Worker | **无影响** | SW 为运行时 cache-first，无资源清单；`.webp` 自然进入缓存 |
| 离线可用性 | 轻微改善 | 缓存条目更小，同配额下可缓存更多 |
| 浏览器兼容 | 需 Safari 14+/Chrome 32+/Firefox 65+ | 私有验收环境，现代浏览器 |
| 回滚 | 容易 | 纯静态，换回上一份 `dist` 即可 |
| 部署复杂度 | 不变 | 仍是一次 `dist` 整体替换 |

---

## 9. 后续验收与回滚

验收门禁 9 项（G1–G9）见 `HUB-07.2-OPTIMIZATION-PLAN.md` §6，其中 G3/G4/G5/G6/G7/G8 已在本轮 A/B 中达成。实施后需重跑同一套 `tools/hub07-2/baseline.mjs` 矩阵，与 `evidence/baseline-*` 逐项对照。

回滚：保留原 `.png` 与上一版 `dist`，任一异常按"目录原子切回"处理；代码级用 `git revert`。本方案不改服务端、不涉及数据迁移，故障面仅限静态资源。

---

## 10. 交付物索引

| 交付物 | 路径 |
| --- | --- |
| 本审计报告 | `docs/hub07-2/HUB-07.2-PERFORMANCE-AUDIT.md` |
| 资源清单（含逐张表） | `docs/hub07-2/HUB-07.2-RESOURCE-INVENTORY.md`、`evidence/image-inventory.csv` |
| 性能基线 | `docs/hub07-2/HUB-07.2-PERFORMANCE-BASELINE.md` |
| 优化方案与实施计划 | `docs/hub07-2/HUB-07.2-OPTIMIZATION-PLAN.md` |
| 与 HUB-07.1 的边界与交接 | `docs/hub07-2/HUB-07.2-HUB071-HANDOFF.md` |
| 图片统计表（CSV） | `evidence/image-inventory.csv`（46 行）、`evidence/compression-matrix.csv`（参数矩阵） |
| 压缩对比样张 | `evidence/quality/*-crop.png`（3× 放大局部）、`*-sheet.png`（整图并排） |
| 真实 Chrome 证据 | `evidence/baseline-*/`、`evidence/optimized-*/`：`run.json`（指标）、`har-*.json`（请求清单）、6 张截图 |
| 复现工具 | `tools/hub07-2/{replica,baseline,image-experiment}.mjs`、`quality_report.py` |
| 实施任务清单 | `HUB-07.2-OPTIMIZATION-PLAN.md` §10（T1–T11） |

---

## 11. 本轮未做 / 待决

1. **未改任何源码**、未替换生产图片、未部署（符合任务约束）；
2. 线上 Nginx 缓存降级与 Cloudflare 不缓存图片 **需 HUB-07.1 决策**（交接文档 §4）；
3. 长任务（渲染层）未改善，`backdrop-filter` / `drop-shadow` 属独立优化项，未纳入本方案；
4. AVIF 与移动端竖版背景是否启动，待二期验收后按首屏体积决定；
5. 本轮实验变体沿用原文件名（`index-*.js|css` 内容已变但未改名），实施时由 Vite 重新哈希，不需要沿用此做法。
