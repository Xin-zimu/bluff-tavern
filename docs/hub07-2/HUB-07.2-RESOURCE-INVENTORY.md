# HUB-07.2 · 诡牌酒馆图片资源清单

**对象**：`Xin-zimu/bluff-tavern` @ `codex/v7.2-party-expansion`（`9e7f88b`），前端产物 `apps/web/dist`（89 MB / 53 文件）
**方法**：源码引用静态扫描 + 真实 Chrome 渲染期显示尺寸探针 + sharp 元数据读取
**数据文件**：`evidence/image-inventory.csv`（逐行可筛选）、`evidence/inventory.json`（原始）、`evidence/convert-stats.json`（转码实测体积）
**生成工具**：`tools/hub07-2/image-experiment.mjs`

---

## 1. 结论摘要

| 项目 | 数值 |
| --- | --- |
| PNG 总数 | 46 |
| 合计体积 | 91,981,973 B = **87.72 MiB** |
| 像素总量 | 46 × 1.57 MP，**全部同为 1.57 MP** |
| 未引用资源 | **0**（46 张全部被引用） |
| 重复资源（同 SHA-256） | **0** |
| 首屏（大厅）加载图片 | 8 张可视图 + 若干 CSS 背景，合计 **21.35 MB** |
| 按显示尺寸 + DPR 重采样后转 WebP | **1.92 MiB**（比值 **45.8×**） |
| 同上转 AVIF | **0.83 MiB**（比值 **106×**） |

核心事实：**没有一张图是按显示尺寸导出的**。46 张图的像素量完全相同（1.57 MP，即 1024×1536 或等面积尺寸），说明它们是同一批 AI 生成原图被直接以 PNG 落盘，既未缩放，也未转码。最小的实际显示窗口只有 43 CSS px（大厅头像），而源图宽 1 230 px，接近 29 倍线性冗余。

因此本轮的主要收益不来自"更聪明的压缩算法"，而来自**把图片缩到它真正被绘制的尺寸**；格式转换是第二层收益。

---

## 2. 按类别汇总

| 类别 | 张数 | 原始 | 目标 WebP | 倍数 | 目标 AVIF | 倍数 |
| --- | --- | --- | --- | --- | --- | --- |
| 角色·胜利立绘 `char_victory` | 8 | 17.55 MiB | 617.3 KiB | 29× | 257.1 KiB | 70× |
| 角色·淘汰 `char_eliminated` | 8 | 16.75 MiB | 183.4 KiB | 93× | 84.5 KiB | 203× |
| 角色·常态 `char_idle` | 8 | 16.20 MiB | 238.7 KiB | 69× | 104.2 KiB | 159× |
| UI 底板/框/牌匾 | 7 | 10.34 MiB | 213.4 KiB | 50× | 79.7 KiB | 133× |
| 道具图标 | 5 | 8.09 MiB | 61.1 KiB | 136× | 25.5 KiB | 325× |
| 牌面 | 2 | 5.84 MiB | 68.7 KiB | 87× | 26.9 KiB | 222× |
| 背景 | 3 | 4.42 MiB | 216.9 KiB | 21× | 123.2 KiB | 37× |
| 特效 | 2 | 3.99 MiB | 195.3 KiB | 21× | 76.7 KiB | 53× |
| 过场（左轮/枪口焰） | 2 | 2.60 MiB | 115.9 KiB | 23× | 41.5 KiB | 64× |
| 桌面纹理 | 1 | 1.95 MiB | 49.7 KiB | 40× | 26.3 KiB | 76× |
| **合计** | **46** | **87.72 MiB** | **1.92 MiB** | **45.8×** | **0.83 MiB** | **106×** |

倍数差异的原因很直接：**显示尺寸越小、原图越浪费**。道具图标只有 58 px，却用 1536×1024 的原图，因此单张收益高达 216×；背景是全屏绘制的，几乎没有尺寸冗余，收益只来自格式（21×）。

---

## 3. 逐张清单

目标像素 = 按"实际显示尺寸 × 设备像素比"取最大值后等比缩放（详见第 4 节推导）；WebP 为 q82 单次转码实测体积（实际发布可对角色/UI 用 q90，体积仅增加 15–25%，见优化方案）。

| # | 资源 | 体积 | 像素 | 透明 | 显示上下文（CSS px） | 目标像素 | WebP | 倍数 |
|---|---|---|---|---|---|---|---|---|
| 1 | `backgrounds/bg_01_tavern_v1.png` | 1.45 MiB | 1672×941 | 否 | body / .app-shell / 错误页 cover 全屏 | 1672×941 | 70.1 KiB | 21× |
| 2 | `backgrounds/bg_lobby.png` | 1.42 MiB | 1672×941 | 否 | .app-shell--lobby cover 全屏 | 1672×941 | 64.3 KiB | 23× |
| 3 | `backgrounds/bg_victory.png` | 1.55 MiB | 1672×941 | 否 | .app-shell--victory cover 全屏 | 1672×941 | 82.5 KiB | 19× |
| 4 | `cards/card_back.png` | 2.63 MiB | 1024×1536 | 否 | 牌背 76×118 CSS（牌堆 / 发牌动画 / reveal 背面） | 330×495 | 33.3 KiB | 81× |
| 5 | `cards/joker.png` | 3.21 MiB | 1024×1536 | 否 | Joker 牌面物件 cover 76×118 | 330×495 | 35.4 KiB | 93× |
| 6 | `characters/bear/eliminated.png` | 2.71 MiB | 1184×1328 | 是 | 对局 / 结算头像 68px | 257×288 | 23.6 KiB | 118× |
| 7 | `characters/cat/eliminated.png` | 1.84 MiB | 1199×1312 | 是 | 同上 | 263×288 | 19.4 KiB | 97× |
| 8 | `characters/fox/eliminated.png` | 1.68 MiB | 1310×1200 | 是 | 同上 | 288×264 | 20.4 KiB | 84× |
| 9 | `characters/frog/eliminated.png` | 2.34 MiB | 1306×1204 | 是 | 同上 | 288×266 | 22.4 KiB | 107× |
| 10 | `characters/panda/eliminated.png` | 2.10 MiB | 1314×1197 | 是 | 同上 | 288×262 | 18.5 KiB | 116× |
| 11 | `characters/rabbit/eliminated.png` | 2.05 MiB | 1237×1272 | 是 | 同上 | 280×288 | 22.9 KiB | 92× |
| 12 | `characters/raccoon/eliminated.png` | 2.10 MiB | 1230×1278 | 是 | 同上 | 277×288 | 27.2 KiB | 79× |
| 13 | `characters/wolf/eliminated.png` | 1.92 MiB | 1254×1254 | 是 | 同上 | 288×288 | 28.9 KiB | 68× |
| 14 | `characters/bear/idle.png` | 2.57 MiB | 1230×1278 | 是 | 选角 82px / 大厅头像 43px / 对局头像 56px | 331×344 | 33.6 KiB | 78× |
| 15 | `characters/cat/idle.png` | 1.83 MiB | 1206×1305 | 是 | 同上 | 318×344 | 29.2 KiB | 64× |
| 16 | `characters/fox/idle.png` | 1.76 MiB | 1312×1199 | 是 | 同上 | 344×314 | 29.5 KiB | 61× |
| 17 | `characters/frog/idle.png` | 2.44 MiB | 1312×1199 | 是 | 同上 | 344×314 | 34.3 KiB | 73× |
| 18 | `characters/panda/idle.png` | 2.07 MiB | 1312×1199 | 是 | 同上 | 344×314 | 26.6 KiB | 80× |
| 19 | `characters/rabbit/idle.png` | 1.66 MiB | 1234×1274 | 是 | 同上 | 333×344 | 27.0 KiB | 63× |
| 20 | `characters/raccoon/idle.png` | 1.97 MiB | 1230×1278 | 是 | 同上 | 331×344 | 29.3 KiB | 69× |
| 21 | `characters/wolf/idle.png` | 1.91 MiB | 1240×1269 | 是 | 同上 | 336×344 | 29.2 KiB | 67× |
| 22 | `characters/bear/victory.png` | 2.54 MiB | 1219×1290 | 是 | 结算立绘 `clamp(156,30vw,244)` 盒 | 529×560 | 83.2 KiB | 31× |
| 23 | `characters/cat/victory.png` | 2.02 MiB | 1199×1312 | 是 | 同上 | 512×560 | 71.4 KiB | 29× |
| 24 | `characters/fox/victory.png` | 2.10 MiB | 1254×1254 | 是 | 同上 | 560×560 | 77.4 KiB | 28× |
| 25 | `characters/frog/victory.png` | 2.53 MiB | 1312×1199 | 是 | 同上 | 560×512 | 89.8 KiB | 29× |
| 26 | `characters/panda/victory.png` | 2.46 MiB | 1230×1278 | 是 | 同上 | 539×560 | 73.5 KiB | 34× |
| 27 | `characters/rabbit/victory.png` | 1.84 MiB | 1225×1284 | 是 | 同上 | 534×560 | 63.3 KiB | 30× |
| 28 | `characters/raccoon/victory.png` | 2.17 MiB | 1214×1295 | 是 | 同上 | 525×560 | 80.8 KiB | 28× |
| 29 | `characters/wolf/victory.png` | 1.88 MiB | 1254×1254 | 是 | 同上 | 560×560 | 77.8 KiB | 25× |
| 30 | `cinematics/muzzle_flash_smoke_v1.png` | 1.51 MiB | 1536×1024 | 是 | 枪口闪光 38%×48% of 470 | 420×280 | 27.8 KiB | 55× |
| 31 | `cinematics/revolver_side_v1.png` | 1.09 MiB | 1774×887 | 是 | `.revolver-stage` ≤470×235 CSS | 1100×550 | 88.0 KiB | 13× |
| 32 | `effects/challenge_burst.png` | 1.97 MiB | 1536×1024 | 是 | 质疑结果 156% 容器内 contain（约 243×162） | 520×347 | 75.5 KiB | 27× |
| 33 | `effects/victory_particles.png` | 2.01 MiB | 1536×1024 | 是 | 胜者光环 ≤280px 圆 | 600×400 | 119.8 KiB | 17× |
| 34 | `items/pocket_watch.png` | 1.68 MiB | 1312×1199 | 是 | 道具图标 58px | 200×183 | 16.5 KiB | 104× |
| 35 | `items/spyglass.png` | 1.79 MiB | 1536×1024 | 是 | 道具图标 58px | 200×133 | 8.5 KiB | 216× |
| 36 | `items/swap_glove.png` | 1.53 MiB | 1254×1254 | 是 | 道具图标 58px | 200×200 | 11.7 KiB | 133× |
| 37 | `items/wax_seal.png` | 1.28 MiB | 1221×1289 | 是 | 道具图标 58px | 189×200 | 10.8 KiB | 122× |
| 38 | `items/wooden_mug.png` | 1.81 MiB | 1254×1254 | 是 | 道具图标 58px | 200×200 | 13.6 KiB | 137× |
| 39 | `textures/dark_walnut_table.png` | 1.95 MiB | 1254×1254 | 否 | 桌面平铺 `background-size` 360–420px | 800×800 | 49.7 KiB | 40× |
| 40 | `ui/challenge_button_plate.png` | 1.54 MiB | 2098×749 | 是 | 质疑按钮底板 300×60 | 700×250 | 37.4 KiB | 42× |
| 41 | `ui/game_emblem.png` | 0.85 MiB | 1672×941 | 是 | `.emblem` 260×144 | 560×315 | 25.0 KiB | 35× |
| 42 | `ui/play_button_plate.png` | 1.91 MiB | 2098×749 | 是 | 按钮底板 300×60，`background-size:100% 100%` | 700×250 | 44.3 KiB | 44× |
| 43 | `ui/portrait_frame_active.png` | 1.47 MiB | 1254×1254 | 是 | 当前回合头像框 68px | 288×288 | 26.4 KiB | 57× |
| 44 | `ui/portrait_frame_eliminated.png` | 1.59 MiB | 1302×1208 | 是 | 淘汰头像框 68px | 288×267 | 25.0 KiB | 65× |
| 45 | `ui/portrait_frame_final.png` | 1.15 MiB | 1271×1238 | 是 | 头像框 52–68px 盒 + 7% inset | 288×281 | 17.7 KiB | 67× |
| 46 | `ui/room_code_plaque.png` | 1.82 MiB | 1942×809 | 是 | `.room-sign` 300×142 | 640×267 | 37.7 KiB | 49× |

---

## 4. 目标尺寸推导

推导口径：**目标像素 ≥ 显示像素 × DPR**，并向上取整到 8 的倍数；不对任何素材做非等比缩放。

| 元素 | 渲染规则（源码位置） | 实际显示 | DPR | 目标 |
| --- | --- | --- | --- | --- |
| 选角头像 | `.character-picker button img { height:82px }`（≤720px 时 72px） | 82×~80 | 3（手机） | 344 高 |
| 大厅/对局头像 | `.character-portrait--small` 52px、`--game` 68px，内部 img 占 82% | 43 / 56 | 3 | 覆盖在 idle 的 344 内 |
| 结算立绘 | `.victory-portrait { clamp(156px,30vw,244px) }`，img 占 82% | ≤200 | 2（桌面） | 560 |
| 道具图标 | `.item-button img { 58px }` | 58 | 3 | 200 |
| 牌面 | `.card {76×118}`、`.reveal-card ≤98×152` | 152 高 | 3 | 495 高 |
| 房间牌匾 | `.room-sign` 300×142，`background-size:100% 100%` | 300×142 | 2 | 640×267 |
| 按钮底板 | `min-height:60px`，宽 ≤300，`100% 100%` 拉伸 | 300×60 | 2 | 700×250 |
| 左轮 | `.revolver-stage { min(72vw,470px) }` | 470×235 | 2 | 1100×550 |
| 枪口焰 | `38%×48% of 470` | 179×113 | 2 | 420 |
| 质疑爆闪 | `.challenge-result img { 156% }` + contain | ~243×162 | 2 | 520 |
| 胜者光环 | `.cinematic-victory::before { min(52vw,280px) }` | 280×280 | 2 | 600 |
| 桌面纹理 | `.table-surface` / `.game-table` 平铺 360–420px | 420 | 2 | 800 |
| 背景 | `center/cover` 全视口 | 1440×900 | 2 | 保持 1672×941（无冗余） |

**背景是唯一没有尺寸冗余的一类**。桌面 1440×900@2 实际需要 2880×1800，现有 1672×941 本已不足；若要提升观感应换更大源图，而不是缩小。本轮对该类只做格式转换。

---

## 5. 引用关系

共 **38 处** 引用（21 处 JS + 17 处 CSS），全部为同源绝对路径 `/assets/...`：

| 引用位置 | 形式 | 数量 |
| --- | --- | --- |
| `src/art.ts` | `CHARACTER_ART`（8 条 idle）、`ITEM_ART`（5）、`CINEMATIC_ART`（2） | 15 |
| `src/art.ts:31` | 模板串 `` `/assets/characters/${id}/${mood}.png` `` | 1 |
| `src/screens/GameScreen.tsx` | `joker.png` ×2、`challenge_burst.png`、`victory_particles.png` | 4 |
| `src/screens/HomeScreen.tsx` | `game_emblem.png` | 1 |
| `src/styles.css` | 背景 ×3、牌背 ×3、桌面纹理 ×2、头像框 ×3、按钮底板 ×2、牌匾 ×1、光环 ×1 | 17 |

关键风险点：`art.ts:31` 是**运行时拼串**，静态搜索 `.png` 会漏掉 `victory.png` / `eliminated.png` 的路径构造。改扩展名时必须同时改这一处模板（本清单已覆盖，24 张角色图全部被动态引用）。

---

## 6. 疑似"未使用/可删"复核结论

原始假设是"可能存在未引用的冗余素材"。核查结果：**不存在**。

- 46 张全部被 CSS 或 TSX 引用，或有动态模板覆盖；
- 无 SHA-256 重复；
- 仓库根 `assets/`（209 MB）是设计源目录，含 `emotes/`、`props/`、`icons/`、其他表情（`bluff/laugh/nervous/shocked/suspicious`）等**未随包发布**的原图 —— 这些不占前端体积，不需要处理；
- `apps/web/public/assets/README.md`（193 B）随产物发布但从不被请求，可日后顺手删除，收益可忽略。

结论：本轮优化不需要删除任何素材，全部收益来自**重采样 + 转码**，这也意味着**没有功能删减风险**。

---

## 7. 首屏必要性分级

按"进入大厅（`room` 建立）那一刻浏览器实际发出的请求"统计，共 11 个请求（8 张角色图 + 2 张 UI 底板 + 1 张背景），实测 **21.35 MB**：

| 优先级 | 资源 | 触发时机 | 说明 |
| --- | --- | --- | --- |
| P0 必须 | `bg_01_tavern_v1.png`、`game_emblem.png` | 首页 | 首屏背景与徽记 |
| P0 必须 | `bg_lobby.png`、`room_code_plaque.png` | 建房/加入后 | 大厅背景与牌匾 |
| P0 必须 | 8×`characters/*/idle.png` | 大厅 | 选角网格一次性渲染 8 张（`loading="lazy"` 但均在视口内，无法真正延迟） |
| P1 立即需要 | `portrait_frame_final.png`、`play_button_plate.png` | 大厅 | 头像框与开始按钮底板 |
| P2 可选 | `characters/*/eliminated.png`、`portrait_frame_active/eliminated.png`、`card_back.png` | 开局后 | 对局内按需，实测在开局瞬间一起拉取 |
| P3 低频 | `victory.png`、`victory_particles.png`、`bg_victory.png` | 结算 | 单局结束才需要 |
| P3 低频 | `items/*`、`challenge_burst.png`、`cinematics/*`、`textures/*` | 对局事件 | 道具/质疑/惩罚演出时才出现 |

**P3 合计约 35 MB，占全量的 40%，但在一局游戏中可能只出现 1–2 次。** 这是"按需加载"的真正落点（见优化方案 D 节）。

---

## 8. 未做事项（本轮边界）

- 未替换 `apps/web/public` 下任何文件，未改源码；
- 未删除、移动任何素材；
- 未评估音频资源（本应用无音频文件，音效为 WebAudio 合成）；
- 未评估 `icons/app-icon.svg`（0.7 KB，忽略）。
