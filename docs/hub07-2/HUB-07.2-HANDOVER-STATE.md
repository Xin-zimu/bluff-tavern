# HUB-07.2 · 实施阶段交接说明（暂停点）

**写下时间**：2026-12-08 22:20（Asia/Shanghai）
**工作区**：`D:/Deepseek WorkSpace/vps/bluff-tavern-hub07-2`
**分支**：`feature/hub07-2-tavern-performance`（未推送）
**当前状态**：一期代码改动 **已完成并提交**；性能矩阵与门禁 **已完成**；
视觉验收与功能回归 **未完成**（本轮在此暂停）。

> **接手后续（2026-12-08 23:12）**：本文件是暂停点快照，下文 §3 的两项阻塞已补齐——
> 功能回归见 `HUB-07.2-REGRESSION-REPORT.md`（双侧 9 步 / 8 断言全 PASS），
> 视觉验收见 `HUB-07.2-VISUAL-QA.md`（静态场景 DPR1+DPR2；新增 §2.3 结算页胜者立绘）。
> 已推送分支并创建 **Draft PR #4**：<https://github.com/Xin-zimu/bluff-tavern/pull/4>
> 未合并、未部署、未触碰生产。

---

## 1. 一句话

改造已落地、性能目标已实测达成、资源门禁全绿；**剩下的是"视觉验收 + 功能回归"两项证据采集**，
其中视觉验收脚本在"自动打到结算"这一段停滞，需要修脚本后重跑。

---

## 2. 已完成（可复现、已入库）

| 项 | 状态 | 证据/位置 |
| --- | --- | --- |
| A 转码工具与资源映射 | ✅ 提交 `1ae37b0` | `tools/hub07-2/image-experiment.mjs`、`docs/hub07-2/asset-map.csv` |
| B 图片产物（46 张 WebP） | ✅ 提交 `0260b2e` | `apps/web/public/assets/**/*.webp`；原 PNG 在 `assets/published-png/` |
| C 引用改写（38 处 + mood 守卫） | ✅ 提交 `6648d1f` | `art.ts`/`styles.css`/`GameScreen.tsx`/`HomeScreen.tsx` |
| D 加载时序（preload/预热/async） | ✅ 提交 `8115b81` | 新增 `src/art-prefetch.ts` |
| G1/G2 资源门禁 | ✅ 通过 | `node tools/hub07-2/asset-gate.mjs` → 46 URL 全 200/image-webp，无 `.png`、无孤儿 |
| 性能矩阵 30 次（5 组合 × 3 重复 × 2 版本） | ✅ 完成 | `docs/hub07-2/evidence/perf/`、`perf-summary.csv` |
| 真冷启动恢复 6 组 | ✅ 完成 | `docs/hub07-2/evidence/cold-evidence/` |
| 文档 | ✅ 已写 | IMPLEMENTATION-REPORT / PERFORMANCE-COMPARISON / VISUAL-QA（结果待补）/ HANDOFF-FOR-CODEX |

### 关键实测（均为此前实测，可引用）

| 指标 | 改造前 | 改造后 |
| --- | --- | --- |
| 图片总量 | 87.72 MiB | **2.21 MiB** |
| dist | 89 MB / 53 文件 | **2.7 MB / 53 文件** |
| 首屏（进大厅） | 21.35 MB | **0.47 MB** |
| LCP（1.6 Mbps/160 ms，桌面） | 10 072 ms | **2 384 ms** |
| LCP（同上，手机） | 9 920 ms | **1 888 ms** |
| 真冷启动→图片可绘制（桌面/手机，慢速） | 59.7 s / 108.0 s | **2.9 s / 2.1 s** |
| 大厅解码内存 | 48.0 MB | **3.4 MB** |
| 已知回退 | DCL 1 104 → 1 317 ms（preload 抢带宽，+213 ms） | 有意取舍，见对比文档 §3.3 |

---

## 3. 未完成与阻塞

### 3.1 视觉验收（阻塞点）

脚本 `tools/hub07-2/visual-qa.mjs` 在 `--side=before` 跑到 **`05-game-start` 之后停滞**：
14 分钟内无新增截图、未写出 `scenes.json`。最后产物时间戳 22:06。

已定位的可能原因（按可能性排序）：

1. **自动对局循环推进不到"最终胜者"**：该循环依赖"我方回合→出牌 / 有人能质疑→质疑"，
   在 2 人局里质疑链路可能反复卡在 cinematic 阶段，10 分钟上限到点后仍要等 `capturePair`，
   而 maxGameMs 到点后若页面不在结算态，`再来一局` 按钮不存在 → 后续 `capturePair` 仍会执行，
   但 `scenes.json` 只在整个 try 结束时写，期间任何一次 CDP 调用挂起就会表现为"无输出"。
2. **CDP 截图在 DPR2、多图页面变慢**（历史上已知，HUB-06 记录过 `Page.captureScreenshot` 明显变慢）。

**修复建议（下次优先做）**：
- 把"跑完一局"与"截图"解耦：先用一个**独立的驱动脚本**把对局打到结算（不截图），
  再对每个目标状态**单独重放/截图**；
- 或把 `capturePair` 改为"只截当前视口、按需 DPR"，并给每次 CDP 调用加超时（`Promise.race` 10 s），
  避免一次调用挂死整轮；
- 或缩短单轮目标：视觉验收只要求覆盖"大厅 / 选角 / 开局 / 出牌 / 质疑结果"，
  "淘汰 / 结算"改用**离线合成**：把 `assets/published-png` 与 `.webp` 在 `state` 里直接渲染对比（已具备该能力，见 §5）。

### 3.2 功能回归（未完成）

`tools/hub07-2/regression.mjs` 刚修完一个 **视口参数 bug**（`Emulation.setDeviceMetricsOverride` 传了 `dpr` 而非 `deviceScaleFactor`，
导致 `-32602 Invalid parameters` 直接退出）。修复已写入工作区，**尚未完整跑通一次**。
下一次直接执行即可（见 §4）。

### 3.3 未做（按原计划本来就在后面）

- 未推送分支、未开 Draft PR（按你的要求，本地验收完成后再推）；
- `HUB-07.2-VISUAL-QA.md` 的"局部锐度表 / 人工复核结论"两节仍是模板；
- `HUB-07.2-REGRESSION-REPORT.md` 尚未创建（回归跑通后据实生成）。

---

## 4. 恢复环境与下一步命令

三个本地进程（**只需本地，不涉及 VPS**）：

```bash
cd "D:/Deepseek WorkSpace/vps/bluff-tavern-hub07-2"

# 1) 后端（3101）
PORT=3101 CLIENT_ORIGIN=http://127.0.0.1:3100 LOG_LEVEL=warn node apps/server/dist/main.js &

# 2) 改造前静态（3100，指向改造前 dist 快照）
node tools/hub07-2/replica.mjs --root=.hub072-tools/dist-before --port=3100 --backend=http://127.0.0.1:3101 &

# 3) 改造后静态（3200，指向当前 dist）
node tools/hub07-2/replica.mjs --root=apps/web/dist --port=3200 --backend=http://127.0.0.1:3101 &
```

> `.hub072-tools/dist-before` 是改造前构建的完整快照（`index-9TF-NsOn.js`，sha256 与生产一致），**不要删除**。

下一步按顺序：

```bash
# ① 先跑功能回归（改造后），约 3–6 分钟；跑通后再对改造前跑一遍做对照
node tools/hub07-2/regression.mjs --url=http://127.0.0.1:3200/ --out=docs/hub07-2/evidence/regression-after
node tools/hub07-2/regression.mjs --url=http://127.0.0.1:3100/ --out=docs/hub07-2/evidence/regression-before

# ② 视觉验收（先修 §3.1 的脚本，再两侧各跑一遍）
node tools/hub07-2/visual-qa.mjs --url=http://127.0.0.1:3100/ --side=before
node tools/hub07-2/visual-qa.mjs --url=http://127.0.0.1:3200/ --side=after
python tools/hub07-2/compare-visual.py

# ③ 补齐 HUB-07.2-VISUAL-QA.md 的 §2/§3，并新建 HUB-07.2-REGRESSION-REPORT.md

# ④ 推送与开 PR（需你再次确认）
git push -u origin feature/hub07-2-tavern-performance
gh pr create --draft --base codex/v7.2-party-expansion --title "HUB-07.2 诡牌酒馆资源与加载性能优化（一期）"
```

---

## 5. 已有资产清单（接手时先看这些）

| 类型 | 路径 |
| --- | --- |
| 代码改动 | `apps/web/src/art.ts`（含 `SHIPPED_MOODS` 守卫）、`styles.css`、`GameScreen.tsx`、`HomeScreen.tsx`、`CinematicLayer.tsx`、`App.tsx`、`art-prefetch.ts`、`index.html` |
| 图片产物 | `apps/web/public/assets/**/*.webp`（46 张，2.21 MiB） |
| 原图备份 | `assets/published-png/**/*.png`（46 张，逐字节原样；README 有恢复命令） |
| 映射表 | `docs/hub07-2/asset-map.csv|json`（旧→新 URL + 双 sha256 + 画质参数） |
| 性能原始数据 | `docs/hub07-2/evidence/perf/<side>-<profile>-<net>/run{1,2,3}.json` |
| 性能汇总 | `docs/hub07-2/evidence/perf/perf-summary.csv|json` |
| 冷启动证据 | `docs/hub07-2/evidence/cold-evidence/*/fresh.json` |
| 视觉截图（未入库） | `docs/hub07-2/evidence/visual/`（改造前已截到 `05-game-start`，约 17 MB） |
| 工具 | `replica.mjs`、`baseline.mjs`、`asset-gate.mjs`、`rebuild.sh`、`perf-matrix.sh`、`aggregate-perf.py`、`regression.mjs`、`visual-qa.mjs`、`compare-visual.py` |

---

## 6. 接手注意事项（踩过的坑）

1. **构建前必须移走旧 dist**：本机沙箱拦截 vite 的 `emptyDir` 批量删除，用 `bash tools/hub07-2/rebuild.sh`，
   不要直接 `pnpm build`（否则报 safe-delete 错误）。
2. **3100 的 replica 会锁住 `.hub072-tools/dist-before` 的文件**：重建前先停掉占用该目录的进程，否则 `mv` 报 Permission denied。
3. **传输量以 replica 侧 `/_stats` 为准**：SW 接管后页面侧 `encodedDataLength` 恒为 0。
4. **`loading="lazy"` 的图片在开始抓取前 `complete=true`**：判定"就绪"必须同时看 `naturalWidth>0` + Resource Timing 已抓取，
   否则会得到"1 ms 就绪"的假象。
5. **同 profile 清缓存 ≠ 冷启动**：Chrome 保留已解码位图的内存副本，必须用全新实例（`--freshResume=true --freshOnly=true`）才是真冷启动。
6. **不要用矩阵里的 `resumeCold` 数字下结论**（见对比文档 §4.2），冷启动以 `cold-evidence` 为准。
7. 视觉验收脚本不要在"打到结算"上死等：`maxGameMs` 到点后要能优雅退出并写出 `scenes.json`（当前是先写文件后退出，
   一旦中间挂起就没有任何输出，这正是本次停滞的表现）。

---

## 7. 生产边界（未变）

- `/srv/bluff-tavern` 未触碰：仍 53 文件 / 89 MB，仓库在 `9e7f88b`，服务未重启；
- 未改 `sw.js`、Nginx、Cloudflare、Basic Auth、服务端与协议；
- 已推送 `feature/hub07-2-tavern-performance` 并创建 **Draft PR #4**（未合并、未部署）：
  <https://github.com/Xin-zimu/bluff-tavern/pull/4>
