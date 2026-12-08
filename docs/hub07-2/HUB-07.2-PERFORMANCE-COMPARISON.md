# HUB-07.2 · 性能对比（改造前 vs 改造后）

**方法**：真实 Chrome（`HeadlessChrome/158.0.0.0`）+ CDP，本地同源复刻 origin，**不使用 Cloudflare**。
每组 5 种设备/网络组合 × **3 次重复**（每次新建 Chrome profile = 冷缓存），报告**中位数**与 min–max 波动。
每次运行前校验冷启动前提：`/` 与主 JS 必须 `transferSize > 0`（真实网络传输），否则整轮作废。

**证据**：`docs/hub07-2/evidence/perf/<side>-<profile>-<net>/run{1,2,3}.json`（原始指标）、
`perf-summary.csv/json`（汇总）、`tools/hub07-2/aggregate-perf.py`（生成脚本）。

---

## 1. 结论摘要（中位数，n=3）

| 指标 | 改造前 | 改造后 | 变化 |
| --- | --- | --- | --- |
| 会话出网总量（2 客户端 × 8 状态） | 83.0–93.7 MB | **3.1–3.3 MB** | **−96.5% ~ −96.6%** |
| 首屏（建房进大厅）增量 | 21.35 MB | **0.47 MB** | **−97.8%** |
| 对局增量 | 18.4–22.7 MB | **1.15–1.17 MB** | −93.7% ~ −94.9% |
| LCP（1.6 Mbps/160 ms，桌面） | 10 072 ms | **2 384 ms** | **−76.3%** |
| LCP（同上，手机 390×844@3） | 9 920 ms | **1 888 ms** | **−81.0%** |
| FCP（1.6 Mbps，桌面） | 1 060 ms | **860 ms** | −18.9% |
| 大厅解码内存（可见图） | **48.0 MB** | **3.4 MB** | −92.9% |
| 大厅图片解码耗时 | 286–368 ms | **29–57 ms** | −85% ~ −90% |
| 对局 TBT（主线程阻塞） | 73–182 ms | 81–203 ms | 无明显变化（见 §5） |
| 控制台错误 / 404 / 第三方域名 | 0 / 0 / 0 | 0 / 0 / 0 | 持平 |

---

## 2. 完整中位数表

| 组 | 会话出网 MB | 大厅增量 MB | 对局增量 MB | FCP ms | LCP ms | DCL ms | 对局 TBT ms | 大厅解码内存 MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| before-desktop-fast | 83.01 | 21.35 | 18.38 | 1044 | 1296 | 75.9 | 160 | 48.0 |
| after-desktop-fast | 3.21 | 0.47 | 1.15 | 1068 | 1068 | 79.9 | 203 | 3.4 |
| before-laptop-fast | 86.22 | 21.35 | 21.58 | 1016 | 1036 | 85.9 | 182 | 48.0 |
| after-laptop-fast | 3.17 | 0.47 | 1.15 | 356 | 864 | 50.1 | 133 | 3.4 |
| before-mobile-fast | 86.21 | 21.35 | 20.43 | 900 | 976 | 85.2 | 98 | 48.0 |
| after-mobile-fast | 3.21 | 0.47 | 1.15 | 696 | 696 | 57.8 | 98 | 3.4 |
| before-desktop-slow | 90.49 | 21.35 | 19.53 | 1060 | 10072 | 1104.5 | 131 | 48.0 |
| after-desktop-slow | 3.12 | 0.47 | 1.17 | 860 | 2384 | 1317.4 | 147 | 3.4 |
| before-mobile-slow | 93.70 | 21.35 | 22.74 | 928 | 9920 | 1090.4 | 73 | 48.0 |
| after-mobile-slow | 3.32 | 0.47 | 1.17 | 680 | 1888 | 1317.0 | 81 | 3.4 |

### 波动范围（min–max，n=3）

| 组 | LCP ms | 会话出网 MB | 冷刷新图片就绪 ms |
| --- | --- | --- | --- |
| before-desktop-fast | 1044–1492 | 83.01–83.59 | 269–1667 |
| after-desktop-fast | 820–1276 | 3.17–3.21 | 98–1579 |
| before-laptop-fast | 1016–1192 | 83.01–86.22 | 382–1107 |
| after-laptop-fast | 748–908 | 3.17–3.21 | 665–1152 |
| before-mobile-fast | 900–1048 | 79.80–86.22 | 239–607 |
| after-mobile-fast | 656–796 | 3.21–3.21 | 514–1100 |
| before-desktop-slow | 10064–10084 | 90.46–90.49 | 84964–105580 |
| after-desktop-slow | 2372–2572 | 2.80–3.17 | 24–34 |
| before-mobile-slow | 9916–9936 | 87.29–93.70 | 87476–106759 |
| after-mobile-slow | 1868–2040 | 3.32–3.36 | 28–154 |

三处需要注意的波动：

1. `before-*-fast` 的会话出网下限（79.8 MB）出现在个别轮次 SW 已缓存部分背景的情形；上限 86 MB 是常态。
2. `after-*-fast` 的 LCP 波动（820–1276 ms）来自本地回环下"几乎不耗时"的抖动，属噪声，不代表真实差异。
3. `after-*-slow` 的冷刷新就绪（24–154 ms）见 §4 的口径澄清——**这不是完整冷启动耗时**。

---

## 3. 分项解读

### 3.1 传输量

- 大厅 21.35 MB → 0.47 MB：8 张选角头像从 16.20 MB 降到 297.4 KiB 是主因，其余为牌匾/按钮底板/大厅背景的格式收益。
- 对局 18.4–22.7 MB → 1.15–1.17 MB：改造后包含 0.35 MB 的**对局资源预热**（D 阶段）与 0.33 MB 实际对局图；预热属于主动行为，可关闭（见 `art-prefetch.ts` 的 `connectionAllowsPrefetch`）。
- 会话总量 3.1–3.3 MB：两个客户端各跑一遍完整流程，含 HTML/JS/CSS（0.34 MB/客户端）。

### 3.2 LCP 与 FCP

- 慢速档 LCP 由 10.07 s / 9.92 s 降到 2.38 s / 1.89 s，降幅 76% / 81%，**超过"降低 60%"的目标**。
- FCP 同时改善（1.06 s → 0.86 s；0.93 s → 0.68 s），因为首屏 CSS 背景图从 1.45 MB 降到 92.8 KiB，不再与 HTML/CSS 抢带宽。
- LCP 元素是 `<img>`（首页徽记），CSS 背景不计入 LCP；但背景缩短了首次内容绘制的时间窗口，间接降低了 LCP。

### 3.3 一处真实回退：DCL / 挂载时间

慢速档 `DCL` 从 1 104.5 ms 变为 1 317.4 ms（+213 ms），React 挂载时间从 1 113 ms 变为 1 328 ms（+215 ms）。

原因明确：`<link rel="preload" as="image" fetchpriority="high">` 让 92.8 KiB 的首屏背景在 1.6 Mbps 链路上**排在 93 KiB 的主 JS 之前**，把脚本执行推迟了约 0.2 s。
对照组（本地回环、无带宽竞争）的变化只有 +4 ms（75.9 → 79.9 ms），印证该回退来自带宽抢占而非代码量。

这是一个**有意的取舍**：以 0.2 s 的挂载延后换取 7.7 s 的 LCP 改善。若后续认为可交互性更优先，可把 `fetchpriority` 降为 `auto` 再测——该开关只需改 `index.html` 一行。

### 3.4 解码内存与解码耗时

- 可见图解码内存 48.0 MB → 3.4 MB（−92.9%）：源图 1250×1270 解码后每张约 6 MB，改造后 344 px 每张约 0.44 MB。
- 大厅图片解码耗时 286–368 ms → 29–57 ms（−85% 以上）：像素量下降 94.6% 的直接结果。
- 这对低内存安卓设备意义最大：原方案在低端机上 8 张选角头像即可吃掉约 50 MB 图像内存。

### 3.5 对局资源预热的效果

`game` 状态的图片就绪时间：改造前 5–287 ms（波动大，取决于是否已缓存），改造后 **5–19 ms**（中位 5–19 ms，见下表）。
这是因为在"全员准备"到"点击开始"之间已经把对局资源取回，开局不再有额外请求。

| 组 | 对局图片就绪（中位） | 说明 |
| --- | --- | --- |
| before-* | 5–287 ms | 波动来自 cinematic 首帧与缓存状态 |
| after-* | 5–19 ms | 预热命中，开局无额外等待 |

---

## 4. 冷刷新口径澄清（回应"0.004 s 图片就绪"）

调查阶段曾报出"冷刷新图片就绪 0.004 s"，该数字**不可作为完整冷启动耗时**，原因有二：

1. **旧脚本的就绪判定有缺陷**：Chrome 对尚未开始抓取的 `loading="lazy"` 图片返回 `complete = true`，导致"已就绪"假象。
2. **"清缓存"不等于"清解码缓存"**：`Network.clearBrowserCache` + 注销 SW + 清 CacheStorage 之后，Chrome 仍可能保留**已解码位图的内存副本**，图片无需再解码即可绘制。

本期已修正并分三种场景重测（`tools/hub07-2/baseline.mjs` 的 `resumeWarm` / `resumeCold` / `resumeFresh`）：

| 场景 | 定义 | 计时起点 | 终点 |
| --- | --- | --- | --- |
| `resumeWarm` | 对局中刷新，SW 与 HTTP 缓存温热 | `Page.reload` 发起 | 牌桌文案出现 + 全部可见图 `naturalWidth>0` 且资源已抓取 |
| `resumeCold` | 同 profile 清 HTTP 缓存 + 注销 SW + 清 CacheStorage 后刷新 | 同上 | 同上（附"网络抓取/缓存命中"计数） |
| `resumeFresh` | **全新 Chrome 实例**，仅注入 `sessionToken` 后刷新（等价换设备/清空浏览器数据） | 同上 | 同上（附计数） |

### 4.1 实测结果（`evidence/cold-evidence/*/fresh.json`）

**真冷启动恢复**（全新 Chrome 实例 + 首次导航，源站出网量证明无本地命中）：

| 组合 | 导航→牌桌文案 | 导航→图片可绘制 | 图片解码 | 该窗口源站出网 | 是否经 SW |
| --- | --- | --- | --- | --- | --- |
| before desktop-slow | 2 751 ms | **59 702 ms** | 12.7 ms | 24.9 MB | 否 |
| after desktop-slow | 2 860 ms | **2 912 ms** | 27.9 ms | 0.62 MB | 是（重注册中） |
| before mobile-slow | 2 050 ms | **107 960 ms** | 75.0 ms | 23.8 MB | 是 |
| after mobile-slow | 2 118 ms | **2 136 ms** | 14.0 ms | 0.66 MB | 是 |
| after desktop-fast | 783 ms | 810 ms | 9.1 ms | 0.47 MB | 是 |
| after mobile-fast | 644 ms | 664 ms | 7.7 ms | 0.47 MB | 是 |

- 慢速链路："图片可绘制"从 **59.7 s / 108.0 s** 降到 **2.9 s / 2.1 s**（−95.1% / −98.0%）。
- "导航→牌桌"两版相近（2.75 s → 2.86 s），因为该时间由 JS 解析 + Socket 建连 + `session:resume` 往返决定，与图片无关。
- `是否经 SW` 一列：改造后的测量轮次里，预热访问注册的 Service Worker 在正式导航中重新生效并参与取包，
  但**源站出网 0.62 MB / 0.66 MB** 证明这些字节确实来自网络而非本地缓存——这是判断"是否真冷启动"的最终依据。
- `warmupUsed=true`：全新 profile 无法在不加载页面的前提下写入 localStorage（`DOMStorage.setDOMStorageItem` 报存储区域不存在），
  退化为"先访问一次（阻断 `sw.js`、随后清 HTTP 缓存与 CacheStorage）再导航"。该预热访问在测量导航前已被清除，
  因此不影响上表数值；此限制已在脚本注释中标注。

### 4.2 同 profile 清缓存刷新（仅供参考，不作结论）

矩阵中的 `resumeCold`（清 HTTP 缓存 + 注销 SW + 清 CacheStorage，但同一浏览器进程）在改造后测到 24–154 ms，
**低于物理下限**（0.44 MB 在 1.6 Mbps 上至少需要约 2.2 s）。原因是 Chrome 保留了**已解码位图的内存副本**，
`naturalWidth>0` 立即成立，而网络仍在后台抓取。

因此该列只说明"同一台设备刷新后观感立即恢复"，**不能**作为冷启动耗时引用；冷启动以 §4.1 为准。

## 5. 未改善项（如实记录）

| 指标 | 改造前 | 改造后 | 说明 |
| --- | --- | --- | --- |
| 对局 TBT | 73–182 ms | 81–203 ms | 无一致改善。主线程压力来自 `backdrop-filter: blur(3px)`、多层 `drop-shadow` 与 8 个头像框合成，与图片无关 |
| DCL / 挂载（慢速） | 1 104 / 1 113 ms | 1 317 / 1 328 ms | 见 §3.3，preload 的带宽取舍 |
| JS 体积 | 292.15 kB | 293.29 kB | +1.1 kB（预热模块与 mood 守卫），gzip 后 +0.8 kB |

---

## 6. 复现

```bash
# 双环境：3100 = 改造前 dist 快照，3200 = 当前 dist
node tools/hub07-2/replica.mjs --root=.hub072-tools/dist-before --port=3100 --backend=http://127.0.0.1:3101 &
node tools/hub07-2/replica.mjs --root=apps/web/dist --port=3200 --backend=http://127.0.0.1:3101 &
PORT=3101 CLIENT_ORIGIN=http://127.0.0.1:3100 node apps/server/dist/main.js &

# 30 次矩阵（5 组合 × 3 重复 × 2 版本）
bash tools/hub07-2/perf-matrix.sh

# 汇总
python tools/hub07-2/aggregate-perf.py

# 冷刷新三场景（含真冷启动）
node tools/hub07-2/baseline.mjs --url=http://127.0.0.1:3200/ --profile=desktop --net=slow \
  --tag=fresh --shots=false --freshResume=true --out=docs/hub07-2/evidence/cold-evidence/after-desktop-slow
```

`--profile` ∈ `desktop|laptop|mobile`；`--net` ∈ `fast|normal|slow`；`--cpuSlow=N` 可叠加 CPU 降速（本轮未启用，保持与调查阶段可比）。
