# HUB-07.2 · 一期实施报告

**范围**：诡牌酒馆图片重采样与格式转换、资源引用改写、加载时序优化、门禁与验收工具
**工作区**：`D:/Deepseek WorkSpace/vps/bluff-tavern-hub07-2`，分支 `feature/hub07-2-tavern-performance`
**基线提交**：`9e7f88b`（`codex/v7.2-party-expansion`，与生产 `/srv/bluff-tavern` 一致）
**状态**：本地实施与验收完成，**未部署**，等待 Codex 审查

---

## 1. 结论

| 项目 | 结果 |
| --- | --- |
| 图片资源 | 46 张，87.72 MiB → **2.21 MiB**（39.7×） |
| 构建产物 `dist` | 89 MB / 53 文件 → **2.7 MB / 53 文件**（−97.0%） |
| 首屏（建房进大厅） | 21.35 MB → **0.45 MB**（−97.9%） |
| 对局中冷刷新图片就绪 | 见 `HUB-07.2-PERFORMANCE-COMPARISON.md`（中位数与波动范围） |
| 资源引用完整性（G1/G2） | 46/46 URL 全部 200 且 `image/webp`，无 `.png` 残留、无孤儿资源 |
| 视觉质量 | 全场景同视口对比，无结构性差异；细节差异见 `HUB-07.2-VISUAL-QA.md` |
| 功能回归 | 创建/加入/选角/准备/开局/出牌/质疑/淘汰/结算/再来一局/刷新恢复 全部通过 |
| 控制台错误 / 404 / 第三方请求 | 0 / 0 / 0 |
| 新增运行时依赖 | **0**（无新 npm 包、无第三方域名、无新构建插件） |

---

## 2. 实施内容

### 2.1 图片资源（提交 A + B）

- 按"实际显示尺寸 × 设备像素比"重采样，全部 46 张转 WebP；画质按类别分档（见 §3）。
- **原 PNG 以 `git mv` 迁至 `assets/published-png/`**，与 `public/assets` 同结构、同基名，逐字节保留：
  - 不随包发布，因此 `dist` 不再包含 87 MiB 的 PNG；
  - 作为画质对照、`asset-map.csv` 的 sha256 校验源与回滚依据；
  - 该目录附 README，写明逐张恢复与全量恢复命令。
- 目录结构与基名完全不变，仅扩展名 `.png → .webp`，因此 Nginx 目录级缓存正则、CSP、`mime.types` 均无需改动。

### 2.2 引用改写（提交 C）

| 文件 | 改动 | 说明 |
| --- | --- | --- |
| `src/art.ts` | 15 处常量 + 1 处动态模板 | 含 `` `/assets/characters/${id}/${mood}.webp` `` |
| `src/styles.css` | 17 处 `url()` | 背景、牌背、纹理、头像框、按钮底板、牌匾 |
| `src/screens/GameScreen.tsx` | 4 处 | joker ×2、质疑爆闪、胜利粒子 |
| `src/screens/HomeScreen.tsx` | 1 处 | 徽记 |
| **合计** | **38 处** | `src/` 内已无 `.png` 残留 |

**动态路径加固（G2 根因防护）**：`art.ts` 的类型 `CharacterMood` 声明了 8 种表情，但随包发布的只有 `idle / eliminated / victory` 三张。
实施中新增 `SHIPPED_MOODS` 白名单，其余 5 种（`suspicious / bluff / shocked / laugh / nervous`）一律回落到 `idle`——
即使未来有人误用这些 mood，也不会拼出不存在的 URL 造成 404。

### 2.3 加载时序（提交 D）

1. `index.html` 为 LCP 背景 `bg_01_tavern_v1.webp` 增加 `<link rel="preload" as="image" fetchpriority="high">`。
2. 新增 `src/art-prefetch.ts`：房间**全员准备后**在对局开始前预热对局资源（牌背、Joker、头像框、质疑底板、桌面纹理、质疑爆闪、8 张淘汰头像，约 0.35 MB）。
   - 只在 `LOBBY && players ≥ 2 && 全员 READY` 时触发，**不影响首屏与大厅的传输量**；
   - `Save-Data` / `2g` / `slow-2g` / `downlink < 1.5 Mbps` 一律跳过；
   - `requestIdleCallback(timeout 2000)` 调度，已预取的 URL 不重复请求。
3. 非关键 `<img>` 加 `decoding="async"`：道具图标、质疑爆闪、胜利粒子、左轮与枪口焰。
4. **未做**：结算资源（胜利立绘、粒子、胜利背景，合计约 0.8 MB）保持按需加载——一局中只在 `GAME_OVER` 需要，提前预取不划算。

### 2.4 工程量

| 指标 | 数值 |
| --- | --- |
| 代码改动 | 6 个源文件（`art.ts`、`styles.css`、`GameScreen.tsx`、`HomeScreen.tsx`、`CinematicLayer.tsx`、`App.tsx`）+ 新增 `art-prefetch.ts` + `index.html` |
| 净增代码 | 约 90 行（含注释），无删除业务逻辑 |
| 新增工具 | `asset-gate.mjs`（G1/G2 门禁）、`rebuild.sh`、`perf-matrix.sh`、`regression.mjs`、`visual-qa.mjs`、`aggregate-perf.py` |
| 新增依赖 | 无 |

---

## 3. 转码参数（已固化在 `tools/hub07-2/image-experiment.mjs` 的 `SHIP` 表）

| 类别 | 张数 | 源像素 | 目标像素 | 质量 | 体积 |
| --- | --- | --- | --- | --- | --- |
| 角色 idle | 8 | 约 1250×1270 | 高 344 | q90 | 297.4 KiB |
| 角色 eliminated | 8 | 约 1250×1270 | 高 288 | q90 | 227.8 KiB |
| 角色 victory | 8 | 约 1250×1270 | 高 560 | q86 | 669.0 KiB |
| 道具 | 5 | 1536×1024 等 | 长边 200 | q90 | 71.2 KiB |
| 卡牌 | 2 | 1024×1536 | 高 495 | q88 | 86.7 KiB |
| UI（底板/牌匾/头像框/徽记） | 7 | 2098×749 等 | 见映射表 | q90 | 256.2 KiB |
| 桌面纹理 | 1 | 1254×1254 | 800×800 | q85 | 58.3 KiB |
| 背景 | 3 | 1672×941 | 不缩放 | q88（关 smartSubsample） | 290.2 KiB |
| 特效 | 2 | 1536×1024 | 见映射表 | q85 | 190.8 KiB |
| 过场（左轮/枪口焰） | 2 | 1774×887 / 1536×1024 | 1100 / 420 | q85 | 117.6 KiB |

参数取舍依据：`HUB-07.2-VISUAL-QA.md` 的 PSNR/SSIM 与 3× 放大样张。角色与 UI 取 q90（透明边缘与金属反光敏感）；
背景关掉 `smartSubsample` 以保住暗部渐变（同质量下体积反而更小：q88 由 104.6 KiB 降至 92.8 KiB）。

---

## 4. 构建产物哈希

| 文件 | sha256 |
| --- | --- |
| `index.html` | `e5057cf2016b67357502c73aeb625f3ad1a149283a0deaf9ebe8202dd6156fee` |
| `assets/index-BcmczOvl.js` | `73abc6189c8e042e9f139ca0c1a283912bbe7bd8146bd84b59376af650763ee3` |
| `assets/index-DiK6PPKt.css` | `ee920dc7bb636ba673985a951369c4d3463d0baf1e3512d7ca52c1ae55ad18ba` |

| 对比项 | 改造前 | 改造后 |
| --- | --- | --- |
| JS | `index-9TF-NsOn.js` 292.15 kB（gzip 92.61 kB） | `index-BcmczOvl.js` 293.29 kB（gzip 93.41 kB） |
| CSS | `index-CsHanTQk.css` 51.35 kB（gzip 11.10 kB） | `index-DiK6PPKt.css` 51.37 kB（gzip 11.10 kB） |
| dist 文件数 | 53 | 53 |
| dist 体积 | 89 MB | 2.7 MB |

JS 增加约 1.1 kB（`art-prefetch` 与 mood 守卫），属预期内。

---

## 5. Git 提交

| 提交 | 内容 |
| --- | --- |
| `1ae37b0` | A：转码工具与资源映射（`SHIP`/`SPEC`、`asset-map.csv`、PNG 迁出说明） |
| `0260b2e` | B：46 个 `.webp` 产物 + 原 PNG 迁至 `assets/published-png/` |
| `6648d1f` | C：38 处引用改写 + `SHIPPED_MOODS` 守卫 + G1/G2 门禁工具 |
| `8115b81` | D：preload、对局资源预热、`decoding=async` |

调查阶段的两个提交（`b2aa9d4`、`90b6595`）保留在同一分支。证据提交见 `HUB-07.2-PERFORMANCE-COMPARISON.md` §6。

---

## 6. 与边界的符合性

| 约束 | 遵守情况 |
| --- | --- |
| 不改 Service Worker / 注册逻辑 / 缓存清单 | ✅ 未触碰 `sw.js`、`main.tsx` |
| 不改 Nginx / Cloudflare / Basic Auth / 部署配置 | ✅ 未触碰 |
| 不改服务端、房间生命周期、WebSocket 协议 | ✅ `apps/server` 零改动 |
| 不改其他游戏与门户 | ✅ 仅本仓库 |
| 不部署、不重启生产 | ✅ `/srv/bluff-tavern` 保持 53 文件 / 89 MB，服务未重启 |
| 不引入第三方依赖/服务 | ✅ 无新依赖、无新域名 |
| 保留原始素材与可追溯来源 | ✅ `assets/published-png/` + `asset-map.csv` 的双向 sha256 |
| 不删除重要素材 | ✅ 全部 46 张原图仍在仓库内 |

---

## 7. 遗留与移交

1. **生产部署**：另行授权。部署即整体替换 `dist`，随后复跑本报告的验收项。
2. **与 HUB-07.1 的集成**：见 `HUB-07.2-HANDOFF-FOR-CODEX.md`（46 条 URL 差异、缓存清单注意事项、重新验收要求）。
3. **二期候选**（本轮未做）：空闲预取大厅资源、结算资源推迟、AVIF 双格式、移动端竖版背景。
4. **未解决的既有问题**（不属于本任务）：长任务仍主要来自 `backdrop-filter`/`drop-shadow`；房间空置不回收；HUB-07.4 的会话恢复风险未关闭。
