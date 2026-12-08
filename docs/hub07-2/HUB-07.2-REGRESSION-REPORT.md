# HUB-07.2 · 功能回归报告

**执行时间**：2026-12-08 22:24–22:29（Asia/Shanghai）
**分支**：`feature/hub07-2-tavern-performance`（接续 `3badaeb`）
**结论**：**改造前 / 改造后双侧全链路 PASS**——9 个步骤、8 项断言全绿，无控制台错误、无 404、无第三方域名。

---

## 1. 环境与方法

| 项 | 值 |
| --- | --- |
| 系统 | Windows 10.0.26100 x64 |
| 浏览器 | 真实 Chrome `158.0.8127.108`（headless=new，1440×900，DPR1，SwiftShader 软件渲染） |
| Node | v24.22.1 |
| 后端 | 本地 `apps/server/dist/main.js`，端口 3101 |
| 改造前副本 | `3100` → `.hub072-tools/dist-before`（`index-9TF-NsOn.js`，sha256 与生产一致） |
| 改造后副本 | `3200` → `apps/web/dist`（当前构建） |

**方法**：`tools/hub07-2/regression.mjs` 启动**两个互相独立的 Chrome 实例**（房主 A / 客机 B），
用 CDP 驱动完整对局链路；所有断言基于页面文本、`Network.responseReceived`、`Log.entryAdded`
与 `Runtime.exceptionThrown`，不依赖界面截图，因此不受渲染速度影响。

覆盖链路：打开首页 → 创建房间 → 加入 → 选角 → 双方准备 → 开局 → **对局中刷新恢复** →
自动对局（出牌 / 质疑 / 惩罚 / 淘汰）→ 结算 → 再来一局。

---

## 2. 结果

### 2.1 步骤

| # | 步骤 | 改造前 (3100) | 改造后 (3200) |
| --- | --- | --- | --- |
| 1 | 打开首页 | PASS | PASS |
| 2 | 创建房间 | PASS | PASS |
| 3 | 加入房间 | PASS | PASS |
| 4 | 角色选择 | PASS | PASS |
| 5 | 双方准备 | PASS | PASS |
| 6 | 开局 | PASS | PASS |
| 7 | 对局中刷新恢复 | PASS | PASS |
| 8 | 对局至结算 | PASS | PASS |
| 9 | 再来一局 | PASS | PASS |

### 2.2 断言

| 断言 | 改造前 | 改造后 |
| --- | --- | --- |
| 无控制台错误 `noConsoleError` | ✅ 0 条 | ✅ 0 条 |
| 无 4xx/5xx `no404` | ✅ 0 条 | ✅ 0 条 |
| 仅同源请求 `sameOriginOnly` | ✅ 仅 `127.0.0.1` | ✅ 仅 `127.0.0.1` |
| 确实出过牌 `playedCards` | ✅ 5 次 | ✅ 6 次 |
| 确实质疑过 `challenged` | ✅ 5 次 | ✅ 6 次 |
| 打到结算 `reachedGameOver` | ✅ | ✅ |
| 再来一局可用 `rematchWorked` | ✅ | ✅ |
| 刷新恢复可用 `resumeWorked` | ✅ | ✅ |

### 2.3 关键观测

| 指标 | 改造前 (3100) | 改造后 (3200) |
| --- | --- | --- |
| 房间码 | `PN5529` | `JHQSHG` |
| 对局时长（开局→结算） | 91.5 s | 104.2 s |
| 刷新恢复（reload→回到第 N 轮） | 233 ms | 350 ms |
| 网络请求数（双客户端合计） | 125 | 153 |
| 出牌 / 质疑次数 | 5 / 5 | 6 / 6 |
| 惩罚、淘汰是否出现 | 是 / 是 | 是 / 是 |

---

## 3. 差异说明（如实记录）

1. **请求数 125 → 153（+28）**：D 阶段的 `art-prefetch.ts` 在"全员准备"后预热 14 个对局资源
   （`GAME_ART` = 6 个固定资源 + 8 个角色的 `eliminated` 立绘），两个客户端各 14 个，合计 +28。
   属预期行为，与性能对比文档 §3.3 中「DCL +213 ms 换 LCP −7.7 s」是同一处取舍。
   若要收敛请求数，可把预热范围限定为"当前 8 个角色中实际可选的"或延后到开局后。
2. **刷新恢复 233 → 350 ms**：单次样本，且房间、手牌、网络状态都不同，**不构成性能结论**；
   两侧都能在 reload 后回到对局（`resumeWorked` PASS），功能层面无差异。
3. **对局时长 91.5 s vs 104.2 s**：出牌/质疑由脚本按页面文本驱动，受随机手牌与过场动画影响，
   不是性能指标。

---

## 4. 证据

```
docs/hub07-2/evidence/regression-before/
  regression.json          # 完整步骤、断言、请求、错误
  01-lobby-host.png … 08-rematch-host.png
docs/hub07-2/evidence/regression-after/
  regression.json
  01-lobby-host.png … 08-rematch-host.png
```

> 截图用于人工复核界面状态；仓库只提交 `regression.json`，PNG 与视觉验收截图一样保留在本地
> （体积原因，`.git/info/exclude` 已排除）。

---

## 5. 本轮对脚本的修复

| 文件 | 问题 | 修复 |
| --- | --- | --- |
| `regression.mjs` | `Emulation.setDeviceMetricsOverride` 传了 `dpr` 而非 `deviceScaleFactor`，CDP 报 `-32602 Invalid parameters` 直接退出 | 改为 `deviceScaleFactor: VIEW.dpr`（本轮首次完整跑通） |
| `visual-qa.mjs` | 无 CDP 超时，一次截图挂起就整轮无输出；`scenes.json` 只在最后写 | 每次调用超时、截图降级重试、每场景落盘、watchdog 兜底 |
| `visual-qa.mjs` | 大厅入场动画未结束时抓图，前后差半个动画帧，SSIM 假性掉到 0.8 | 抓图前 `settle()` 等有限动画收敛 |
| `visual-qa.mjs` | 游戏内过场连拍 DPR1/DPR2 时间差 2–4 s，抓到的不是同一帧 | 动态场景只抓 DPR1，DPR2 仅用于静态场景 |

---

## 6. 复现

```bash
cd "D:/Deepseek WorkSpace/vps/bluff-tavern-hub07-2"

# 环境（三个本地进程）
PORT=3101 CLIENT_ORIGIN=http://127.0.0.1:3100 LOG_LEVEL=warn node apps/server/dist/main.js &
node tools/hub07-2/replica.mjs --root=.hub072-tools/dist-before --port=3100 --backend=http://127.0.0.1:3101 &
node tools/hub07-2/replica.mjs --root=apps/web/dist --port=3200 --backend=http://127.0.0.1:3101 &

# 回归
node tools/hub07-2/regression.mjs --url=http://127.0.0.1:3200/ --out=docs/hub07-2/evidence/regression-after
node tools/hub07-2/regression.mjs --url=http://127.0.0.1:3100/ --out=docs/hub07-2/evidence/regression-before
```

脚本以 `regression.json` + 退出码表达结果：`0` = 全部断言通过，`1` = 存在未通过项或致命错误。

---

## 7. 边界

- 仅本地 replica，未触碰生产 `/srv/bluff-tavern`；
- 未改服务端、协议、`sw.js`、Nginx、Cloudflare；
- 未推送、未开 PR。
