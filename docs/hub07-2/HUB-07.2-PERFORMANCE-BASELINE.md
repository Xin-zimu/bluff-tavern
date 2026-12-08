# HUB-07.2 · 诡牌酒馆性能基线

**对象**：`Xin-zimu/bluff-tavern` @ `9e7f88b`（`codex/v7.2-party-expansion`），生产构建 `apps/web/dist`
**测量方式**：真实 Chrome（`--headless=new`）+ CDP，同源复刻 origin，逐状态截图 + 请求清单（HAR）
**证据目录**：`evidence/baseline-*/`（基线）、`evidence/optimized-*/`（WebP 变体），每个目录含 `run.json`、`har-host.json`、`har-guest.json`、6 张截图

---

## 1. 结论摘要

| 指标 | 基线（现状） | 目标 | 实测（WebP 变体） | 达成 |
| --- | --- | --- | --- | --- |
| 首屏（建房进大厅）传输量 | **21.35 MB** | ≤5 MB | **0.38 MB** | 是（≤3 MB 亦达成） |
| 全部图片资源体积 | 87.72 MiB | ≤20 MiB | **1.92 MiB** | 是 |
| 冷缓存加载耗时（LCP，1.6 Mbps/160 ms） | 10.04 s | 降 ≥60% | **2.04 s（−79.6%）** | 是 |
| 对局中冷刷新后图片可用 | 57.4 s | ≤1 个回合（15 s） | **0.004 s** | 是 |
| 控制台错误 | 0 | 0 | **0** | 是 |
| 第三方请求 | 0 | 不新增 | **0** | 是 |
| 视觉质量 | — | 无明显退化 | PSNR 33.3 / SSIM 0.982（q82） | 见 §7 |

一句话结论：**首屏 21.35 MB 中有 99% 是可以消除的像素冗余**，不是网络问题、不是 CDN 问题。

---

## 2. 测量方法

### 2.1 为什么要复刻而不是直接压生产

- 生产站点有 Basic Auth + Cloudflare，且本机到泰国机房下行实测约 11 KB/s；直接压生产既不可复现，也会污染线上下游指标。
- 因此采用"**同源本地复刻 + 产物哈希对齐**"：本机 `pnpm build` 产出的 `index-9TF-NsOn.js`（sha256 `c33c033b…`）与 `index-CsHanTQk.css`（`6555ab0f…`）**与生产逐字节相同**，说明复刻的渲染输入与线上一致。
- 复刻服务 `tools/hub07-2/replica.mjs` 复制线上 origin 的三条关键语义：
  1. 除 `/sw.js` 外全部响应 `Cache-Control: private, no-store`（线上实测如此，见交接文档 §4）；
  2. 文本类资源 gzip（阈值 1024 B，`application/javascript`、`text/css`）；
  3. `/socket.io/` 反代并保留 WebSocket 升级；不存在的路径回落 `index.html`（与 `try_files` 一致）。
- **不含 Cloudflare**。因此测出的传输量是"源站出网量"，比"经 CF 命中缓存"更保守；实测线上图片当前为 `cf-cache-status: BYPASS`，与本复刻等价。

### 2.2 设备与网络矩阵

| 组合 | 视口 | DPR | 网络（CDP 整形） |
| --- | --- | --- | --- |
| desktop / fast | 1440×900 | 1 | 不限速（本机回环） |
| laptop / fast | 1280×800 | 2 | 同上 |
| mobile / fast | 390×844（Pixel 7 UA） | 3 | 同上 |
| desktop / slow | 1440×900 | 1 | 1.6 Mbps 下行 / 0.75 Mbps 上行 / 160 ms RTT |
| mobile / slow | 390×844 | 3 | 同上 |

`slow` 档约等于弱 3G / 跨境高延迟链路的量级，与本项目"朋友在境外连泰国源站"的场景接近。

### 2.3 采集的状态序列

`home`（冷启动）→ `lobby`（建房并进入大厅）→ `guestHome`（客机冷启动）→ `guestLobby`（客机加入）→ `character`（选角）→ `game`（开局对局）→ `resumeWarm`（对局中热刷新）→ `resumeCold`（清 HTTP 缓存 + 注销 SW 后的冷刷新）。

每个状态记录：源站写出的响应字节数（复刻服务侧计量）、请求数、可见图片数与就绪数、FCP/LCP/DCL/load、`Performance.getMetrics` 的 Task/Script/Layout 时长与 JS 堆、长任务（longtask）总和、`<img>` 解码后像素内存估算、控制台错误、截图、逐请求清单。

**两条口径说明（重要，影响引用方式）**：

1. **传输量不用 CDP 的 `encodedDataLength`。** 首次访问中 Service Worker 会在 `activate` 后 `clients.claim()` 接管页面，此后页面侧该字段恒为 0（实测首版采样因此严重低估）。改由复刻服务侧记账，与"源站出网"同口径。
2. **字节数在"响应写出"时记账，不等于"到达浏览器"的时间。** 因此在某个状态快照上看到的增量，表示"该状态向源站索取的资源总量"，而**不是**这些字节全部到达的时刻。这一口径足以支撑体积类结论（首屏 21.35 MB、对局 22.74 MB），但**不能**用来推断交付完成时间；交付时间一律以 LCP、`resumeCold` 的图片就绪时间为准。
3. **`<img>` 就绪判定在 `loading="lazy"` 元素上不可靠**：Chrome 对尚未开始抓取的懒加载图片返回 `complete=true`，导致"就绪 1 ms"的假象。因此本报告**不采用** `lobby` 状态的 imageReady 数值，仅在图片确定处于抓取中的状态（`game`、`resumeCold`）引用该指标。

---

## 3. 传输量

### 3.1 会话总量（两个客户端 × 8 个状态）

| 组合 | 基线 | WebP 变体 | 降幅 |
| --- | --- | --- | --- |
| desktop / fast | 88.91 MB | 2.05 MB | **−97.7%** |
| laptop / fast | 88.99 MB | 2.09 MB | **−97.7%** |
| mobile / fast | 88.91 MB | 2.12 MB | **−97.6%** |
| desktop / slow | 87.29 MB | 2.08 MB | **−97.6%** |
| mobile / slow | 92.04 MB | 2.16 MB | **−97.7%** |

### 3.2 逐状态增量（desktop / fast，源站出网 MB）

| 状态 | 基线 | 变体 | 说明 |
| --- | --- | --- | --- |
| home | 2.40 | 0.20 | 背景 1.45 MB + 徽记 0.85 MB |
| lobby | **21.35** | **0.38** | 大厅背景、牌匾、8 张角色 idle、头像框、按钮底板 |
| guestHome | 2.40 | 0.20 | 客机独立冷启动 |
| guestLobby | 19.44 | 0.33 | |
| character | 0.00 | 0.00 | 8 张 idle 已在大厅加载完毕 |
| game | **22.74** | **0.33** | 淘汰/胜利立绘、牌背、纹理、道具、过场、特效 |
| resumeWarm | 2.40 | 0.19 | SW 已接管，仍会重取未被缓存的背景 |
| resumeCold | 12.85 | 0.34 | |

首屏 21.35 MB 的构成（实测，按 URL 逐条计量）：

| 资源 | 体积 | 占比 |
| --- | --- | --- |
| 8 × `characters/*/idle.png` | 16.20 MB | 75.9% |
| `ui/play_button_plate.png` | 1.91 MB | 8.9% |
| `ui/room_code_plaque.png` | 1.82 MB | 8.5% |
| `backgrounds/bg_lobby.png` | 1.42 MB | 6.7% |

**结论：仅"把 8 张选角头像缩到 344 px、转 WebP"一项，就消掉首屏 16.20 MB。** JS/CSS 共 0.34 MB（gzip 后 103 KB），在更早的首页阶段即已完成，不是瓶颈。

---

## 4. 加载时序

| 指标 | 基线 desktop/slow | 变体 desktop/slow | 基线 mobile/slow | 变体 mobile/slow |
| --- | --- | --- | --- | --- |
| FCP | 1.06 s | **0.83 s** | 0.95 s | **0.70 s** |
| LCP | **10.04 s** | **2.04 s** | 9.97 s | **1.61 s** |
| DCL | 1.10 s | 1.09 s | 1.11 s | 1.09 s |
| load | 1.10 s | 1.09 s | 1.11 s | 1.09 s |

| 指标 | 基线 desktop/fast | 变体 desktop/fast |
| --- | --- | --- |
| FCP | 1.10 s | 1.00 s |
| LCP | 1.10 s | 1.00 s |

三点解读：

1. **LCP 在慢速网络下由图片决定**（10 s ↔ 2 s），在本地回环下几乎没有差别（1.10 s ↔ 1.00 s）——本地网络不是瓶颈时，优化自然"看不出效果"，这是预期而非失败。
2. **DCL/load 完全不变**（1.10 s ↔ 1.09 s）：因为它们只等 HTML/JS/CSS，这几项本来就只有 0.34 MB。这反过来证明瓶颈单一。
3. 桌面 fast 档 LCP 从 1096 ms 降到 1000 ms，降幅 8.8%，属于"图片解码与首帧竞争"的次要收益，不作为主要论据。

---

## 5. 图片就绪、内存与主线程

| 指标（desktop/slow） | 基线 | 变体 |
| --- | --- | --- |
| 对局首帧图片就绪 | 152 ms | 2 ms |
| **对局中冷刷新后图片就绪** | **57 385 ms** | **4 ms** |
| 大厅可见图解码后像素内存 | **48.0 MB** | **3.4 MB** |
| 对局可见图解码后像素内存 | 18.0 MB | 0.4 MB |
| JS 堆（对局中） | 2.1 MB | 2.4 MB |
| 长任务总和（进入对局） | 168 ms | 179 ms |

补充事实（用于解释"为什么 `loading="lazy"` 没能救首屏"）：`LobbyScreen.tsx:212` 的角色图带有 `loading="lazy"`，但实测进入大厅时源站字节仍增加 **21.35 MB**，即 8 张图**全部**被请求。原因有二：8 个按钮都在首屏视口内（懒加载不生效），且选角网格采用 `grid-template-columns: repeat(4, …)`，8 张图在初始布局中即处于可视区。

长任务（main-thread longtask）没有一致改善（168→179 ms、262→197 ms、198→219 ms，组合间互有升降）。这说明进入对局时的主线程压力主要来自 **`backdrop-filter: blur(3px)`、多层 `drop-shadow` 与 8 个头像框的合成**，而非图片解码。该项属于渲染层优化，本轮不宣称收益。

---

## 6. 对局中刷新恢复

这是 HUB-06 §5.4 记录的功能性缺陷所在：冷缓存刷新时首屏加载超过 15 秒回合长度，玩家在"看着加载"的过程中被服务器自动出牌。

| 场景 | 基线 | 变体 |
| --- | --- | --- |
| 热刷新（SW 已接管）到牌桌 | 264 ms | 248 ms |
| 冷刷新到牌桌（DOM 出现） | 1 733 ms | 1 957 ms |
| **冷刷新到"图片可用"** | **57 385 ms（桌面）/ 93 758 ms（手机）** | **4 ms** |
| 期间被自动出牌 | 是：手牌 5 → 3 张，牌桌显示"已出 4 张" | 否：回到牌桌时仍是"已出 0 张" |
| 最终是否回到牌桌 | 是（但已错过 ≥3 个回合） | 是（≈2 s 内） |

证据：`evidence/baseline-desktop-slow/6-resume-cold-guest.png`（手牌只剩 3 张、已出 4 张、剩余 5 s）对比 `evidence/optimized-desktop-slow/6-resume-cold-guest.png`（5 张手牌、已出 0 张、剩余 2 s）。

**测量口径纠正**：首版脚本把"刷新瞬间短暂渲染出的大厅画面"误判为"掉回大厅"（`fellBackToLobby=true`），实测该帧只是 `session:resume` 返回前的中间态，两个版本最终都回到了牌桌。真正的问题是**图片可用时间**，不是会话丢失。此处以修正后的数据为准。

---

## 7. 控制台、第三方请求与联机

| 检查 | 基线 | 变体 |
| --- | --- | --- |
| 控制台错误 | **0** | **0** |
| 请求域名 | 仅 `127.0.0.1`（同源） | 仅 `127.0.0.1` |
| 第三方请求 | **0** | **0** |
| 创建房间 / 加入 / 准备 / 开局 | 通过 | 通过 |
| 客机收到对局状态 | 通过（`guestInGame=true`） | 通过 |
| 对局中刷新回到同一牌桌 | 通过（但耗时 57 s） | 通过（≈2 s） |

注：运行中曾出现 `favicon.ico 404` 的控制台错误，经核查为**复刻服务的严格 404 行为**所致；生产 Nginx 对该路径 `try_files` 回落 `index.html` 返回 200（已用 `curl` 在生产实测确认）。复刻服务已改为同语义后重跑，两版本均为 0 错误。

---

## 8. 测量限制（必须随结论一起引用）

1. **不含 Cloudflare 与跨洲链路**。真实用户从境外访问泰国源站的实际耗时 = 本报告的慢速档 + 跨境 RTT 波动；优化后的绝对数值会更高，但**相对降幅不受影响**（同一链路、同一形状的字节流）。
2. **`--headless=new` 不是有头浏览器**，合成与光栅路径略有差异；`backdrop-filter` 在 headless+SwiftShader 下通常偏慢，因此长任务数据偏保守。
3. **单机回环的 `fast` 档**只用于对齐"非网络瓶颈"场景，不能当作生产耗时。
4. **图片就绪时间只在大厅以外的状态可引用**：懒加载元素在开始抓取前即返回 `complete=true`，`lobby` 的 imageReady 不可用（详见 §2.3 口径说明第 3 条）。
5. **15 秒回合的自动出牌**取决于服务端调度，样本量小（每组合 1 次冷刷新）；结论方向明确，绝对次数存在波动。
6. `Performance.getMetrics` 的 `JSHeapUsedSize` 不含图片解码内存；解码内存由 `<img>` 的 `naturalWidth × naturalHeight × 4` 汇总估算，仅计可见图。

---

## 9. 复现步骤

```bash
# 1) 构建（产物哈希须与生产一致）
cd bluff-tavern-hub07-2
pnpm install --frozen-lockfile
pnpm build

# 2) 起后端与复刻服务（基线 3100 / 变体 3200）
PORT=3101 CLIENT_ORIGIN=http://127.0.0.1:3100 node apps/server/dist/main.js
node tools/hub07-2/replica.mjs --root=apps/web/dist --port=3100 --backend=http://127.0.0.1:3101
node tools/hub07-2/replica.mjs --root=.hub072-tools/variant-webp --port=3200 --backend=http://127.0.0.1:3101

# 3) 采集（每个组合一条命令）
node tools/hub07-2/baseline.mjs --url=http://127.0.0.1:3100/ \
  --profile=desktop --net=slow --out=docs/hub07-2/evidence/baseline-desktop-slow

# 4) 生成优化变体（WebP + 引用改写，不改源码）
HUB072_SHARP=../.hub072-tools/node_modules/sharp \
  node tools/hub07-2/image-experiment.mjs --mode=variant
```

`--profile` 支持 `desktop|laptop|mobile`，`--net` 支持 `fast|normal|slow`，`--cpuSlow=N` 可叠加 CPU 降速（本报告未启用）。
