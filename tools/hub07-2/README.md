# HUB-07.2 工具集

复现 `HUB-07.2-PERFORMANCE-BASELINE.md` 与 `HUB-07.2-RESOURCE-INVENTORY.md` 中的全部数据。
本目录**不参与应用构建**，也不在 pnpm workspace 内（`pnpm-workspace.yaml` 只包含 `apps/*` 与 `packages/*`），因此不会污染前端依赖。

| 文件 | 作用 |
| --- | --- |
| `replica.mjs` | 同源复刻 origin：静态托管 + gzip + `/socket.io` 反代 + WS 升级 + 源站级字节计量（`/_stats`）。缓存头与 `try_files` 回落行为对齐线上 Nginx。 |
| `baseline.mjs` | 真实 Chrome（CDP，无第三方依赖）跑完整状态序列，采集传输量、FCP/LCP/DCL、长任务、JS 堆、解码内存、控制台错误、截图、逐请求清单。 |
| `image-experiment.mjs` | 四种模式：`inventory`（资源清单）、`probe`（多参数对比样张）、`convert`（全量转码）、`variant`（用转换结果构建可 A/B 的 `dist` 副本，不改源码）。 |
| `quality_report.py` | 画质评估：PSNR / SSIM / 透明边缘误差，按真实合成背景（`#231713`）度量，并输出 3× 放大对比样张。 |

## 依赖

- Node 22+（`baseline.mjs` 使用内置 `WebSocket`，无需 npm 依赖）
- Chrome（默认路径 `C:\Program Files\Google\Chrome\Application\chrome.exe`，可改 `CHROME` 常量）
- `sharp`：不在应用依赖中，用 `HUB072_SHARP` 指向任意已安装位置
- Python 3 + `numpy` + `Pillow`（仅 `quality_report.py`）

## 最小复现

```bash
cd bluff-tavern-hub07-2
pnpm install --frozen-lockfile && pnpm build

# 后端（注意：生产占 3001，本地换 3101）
PORT=3101 CLIENT_ORIGIN=http://127.0.0.1:3100 LOG_LEVEL=warn node apps/server/dist/main.js &
node tools/hub07-2/replica.mjs --root=apps/web/dist --port=3100 --backend=http://127.0.0.1:3101 &

# 基线采集
node tools/hub07-2/baseline.mjs --url=http://127.0.0.1:3100/ --profile=desktop --net=slow \
  --out=docs/hub07-2/evidence/baseline-desktop-slow

# 生成 WebP 变体并采集
HUB072_SHARP=/path/to/node_modules/sharp node tools/hub07-2/image-experiment.mjs --mode=variant
node tools/hub07-2/replica.mjs --root=.hub072-tools/variant-webp --port=3200 --backend=http://127.0.0.1:3101 &
node tools/hub07-2/baseline.mjs --url=http://127.0.0.1:3200/ --profile=desktop --net=slow \
  --out=docs/hub07-2/evidence/optimized-desktop-slow
```

## 注意事项

- `baseline.mjs` 每次都新建临时 Chrome profile（互不共享 localStorage / 缓存），两个客户端等价两台机器。
- 传输量以 `replica.mjs` 的 `/_stats` 为准：Service Worker 接管后，页面侧 `encodedDataLength` 恒为 0，不可用。
- 字节数在"响应写出"时记账，代表**该屏索取的资源总量**，不代表到达时间；交付时间看 LCP 与 `resumeCold` 的图片就绪。
- `loading="lazy"` 的 `<img>` 在开始抓取前即 `complete=true`，因此大厅场景的 imageReady 指标不可信（脚本保留该字段仅为记录，不用于结论）。
- 变体沿用原文件名（`index-*.js|css` 内容已改但未改名），仅为实验方便；正式实施由 Vite 重新哈希。
