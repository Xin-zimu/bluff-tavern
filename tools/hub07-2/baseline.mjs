// HUB-07.2 性能基线采集：真实 Chrome + CDP，无第三方依赖。
// 覆盖：大厅冷启动 → 建房进入大厅 → 客机冷启动+加入 → 选角 → 开局对局 → 刷新恢复（热/冷）。
// 设备：desktop 1440x900@1 / laptop 1280x800@2 / mobile 390x844@3（UA 仿真）。
// 网络：fast（不整形）/ normal（20Mbps,40ms）/ slow（1.6Mbps,160ms，3G 量级）。
//
// 传输量口径：以复刻服务实际写出的字节为准（/_stats），与线上 origin 出网同口径；
// 因为首次访问中 Service Worker 会在 activate 后 clients.claim() 接管页面，
// 此后页面侧的 encodedDataLength 恒为 0，不能用它统计实际传输。
//
// usage: node tools/hub07-2/baseline.mjs --url=http://127.0.0.1:3100/ --profile=desktop --net=fast --out=docs/hub07-2/evidence/baseline-desktop-fast

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=')
    return [k, v.join('=') || true]
  }),
)
const BASE_URL = argv.url || 'http://127.0.0.1:3100/'
const STATS = new globalThis.URL('/_stats', BASE_URL).href
const profileName = argv.profile || 'desktop'
const netName = argv.net || 'fast'
const outDir = resolve(argv.out || `docs/hub07-2/evidence/baseline-${profileName}-${netName}`)
const cpuSlow = Number(argv.cpuSlow || 1)
mkdirSync(outDir, { recursive: true })

const PROFILES = {
  desktop: { width: 1440, height: 900, dpr: 1, mobile: false },
  laptop: { width: 1280, height: 800, dpr: 2, mobile: false },
  mobile: {
    width: 390,
    height: 844,
    dpr: 3,
    mobile: true,
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  },
}
const NETS = {
  fast: null,
  normal: { latency: 40, downloadThroughput: (20 * 1024 * 1024) / 8, uploadThroughput: (8 * 1024 * 1024) / 8, connectionType: 'wifi' },
  slow: { latency: 160, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (0.75 * 1024 * 1024) / 8, connectionType: 'cellular3g' },
}
const P = PROFILES[profileName]
const NET = NETS[netName]
if (!P) throw new Error(`unknown profile ${profileName}`)
if (netName !== 'fast' && !NET) throw new Error(`unknown net ${netName}`)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const OBSERVER_SCRIPT = `
window.__hub = { lcp: [], fcp: null, lt: [], errors: [], rootAt: null, nav: null };
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint' && window.__hub.fcp === null) window.__hub.fcp = e.startTime; }).observe({ type: 'paint', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__hub.lcp.push({ t: e.startTime, size: e.size, tag: e.element ? e.element.tagName : null, cls: e.element && e.element.className ? String(e.element.className).slice(0, 40) : null, url: e.url || null }); }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__hub.lt.push({ t: e.startTime, d: e.duration }); }).observe({ type: 'longtask', buffered: true });
  // React 挂载完成时刻：首个子节点插入 #root 的 performance.now()
  new MutationObserver(() => {
    if (window.__hub.rootAt !== null) return;
    const root = document.getElementById('root');
    if (root && root.childElementCount > 0) window.__hub.rootAt = performance.now();
  }).observe(document, { childList: true, subtree: true });
} catch (e) { window.__hub.errors.push(String(e)); }
`

async function launchBrowser(tag) {
  const profile = mkdtempSync(join(tmpdir(), `hub072-${tag}-`))
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--hide-scrollbars',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--autoplay-policy=no-user-gesture-required',
      `--window-size=${P.width},${P.height}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 200 && !existsSync(portFile); i++) await sleep(100)
  if (!existsSync(portFile)) throw new Error('Chrome 未暴露 DevTools 端口')
  const [port, wsPath] = readFileSync(portFile, 'utf8').trim().split('\n')
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`)
  await new Promise((res, rej) => {
    ws.onopen = res
    ws.onerror = rej
  })
  let nextId = 1
  const pending = new Map()
  const listeners = new Map()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result)
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) || []) fn(msg.params, msg.sessionId)
    }
  }
  const send = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      const id = nextId++
      pending.set(id, { res, rej })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  return {
    send,
    listeners,
    close() {
      try {
        chrome.kill()
      } catch {}
      try {
        ws.close()
      } catch {}
      setTimeout(() => {
        try {
          rmSync(profile, { recursive: true, force: true })
        } catch {}
      }, 400)
    },
  }
}

async function openClient(browser, name) {
  const { send, listeners } = browser
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const S = (m, p) => send(m, p, sessionId)
  for (const domain of ['Page', 'Runtime', 'Log', 'Network', 'Performance']) await S(`${domain}.enable`)
  await S('DOMStorage.enable')
  await S('Page.addScriptToEvaluateOnNewDocument', { source: OBSERVER_SCRIPT })
  if (P.ua) await S('Emulation.setUserAgentOverride', { userAgent: P.ua, platform: 'Android' })
  await S('Emulation.setDeviceMetricsOverride', { width: P.width, height: P.height, deviceScaleFactor: P.dpr, mobile: P.mobile })
  if (NET) await S('Network.emulateNetworkConditions', { offline: false, ...NET })
  if (cpuSlow > 1) await S('Emulation.setCPUThrottlingRate', { rate: cpuSlow })

  const client = { name, S, sessionId, requests: [], byId: new Map(), consoleErrors: [], stats: [], loadWaiters: [] }
  const on = (m, fn) => listeners.set(m, [...(listeners.get(m) || []), fn])
  on('Log.entryAdded', (p, sid) => {
    if (sid === sessionId && p.entry?.level === 'error') client.consoleErrors.push({ text: (p.entry.text || '').slice(0, 240), url: p.entry.url || '' })
  })
  on('Runtime.exceptionThrown', (p, sid) => {
    if (sid === sessionId) client.consoleErrors.push({ text: (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').slice(0, 240), url: '' })
  })
  on('Network.requestWillBeSent', (p, sid) => {
    if (sid !== sessionId) return
    const rec = {
      url: p.request.url,
      type: p.type,
      method: p.request.method,
      initiator: p.initiator?.type || '',
      status: null,
      mimeType: '',
      fromDiskCache: false,
      fromServiceWorker: false,
      failed: false,
    }
    client.requests.push(rec)
    client.byId.set(p.requestId, rec)
  })
  on('Network.responseReceived', (p, sid) => {
    if (sid !== sessionId) return
    const rec = client.byId.get(p.requestId)
    if (!rec) return
    rec.status = p.response.status
    rec.mimeType = p.response.mimeType
    rec.fromDiskCache = Boolean(p.response.fromDiskCache)
    rec.fromServiceWorker = Boolean(p.response.fromServiceWorker)
    Object.assign(rec, { headers: p.response.headers })
  })
  on('Network.loadingFailed', (p, sid) => {
    if (sid !== sessionId) return
    const rec = client.byId.get(p.requestId)
    if (!rec) return
    rec.failed = true
    rec.errorText = p.errorText
  })
  on('Page.loadEventFired', (p, sid) => {
    if (sid !== sessionId) return
    const waiters = client.loadWaiters.splice(0)
    for (const w of waiters) w()
  })
  return client
}

const evalJs = async (c, expression) => {
  const r = await c.S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) {
    const detail = r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'eval error'
    throw new Error(`${c.name}: ${String(detail).slice(0, 400)}`)
  }
  return r.result?.value
}
const bodyText = (c) => evalJs(c, `document.body.innerText.replace(/\\s+/g, ' ').trim()`)
const SHOTS = argv.shots !== 'false'
const shot = async (c, file) => {
  if (!SHOTS) return
  const { data } = await c.S('Page.captureScreenshot', { format: 'png' })
  writeFileSync(file, Buffer.from(data, 'base64'))
}

async function waitFor(c, test, timeoutMs, label) {
  const started = Date.now()
  let last = ''
  while (Date.now() - started < timeoutMs) {
    last = await bodyText(c).catch(() => '')
    if (test(last)) return { ok: true, ms: Date.now() - started, text: last }
    await sleep(200)
  }
  return { ok: false, ms: Date.now() - started, text: last, timedOut: label }
}

// 图片"可绘制"判定：必须同时满足
//   1. naturalWidth > 0（已解码出像素）
//   2. 该 URL 在 Resource Timing 中出现且 responseEnd > 0（证明确实抓取过）
// 这样可排除 loading="lazy" 元素在尚未开始抓取时 complete=true 的假象。
// 计时起点：本函数被调用的时刻（即该界面已渲染、图片已插入 DOM 之后），
// 与导航起点的关系由各状态单独记录，不混用。
async function waitImagesPainted(c, timeoutMs) {
  const started = Date.now()
  let last = { total: 0, pending: 0 }
  while (Date.now() - started < timeoutMs) {
    last = await evalJs(
      c,
      `(() => {
        const v = [...document.images].filter((i) => i.getClientRects().length > 0);
        const fetched = new Set(performance.getEntriesByType('resource')
          .filter((r) => r.responseEnd > 0)
          .map((r) => r.name.split('?')[0]));
        const pending = v.filter((i) => {
          const src = (i.currentSrc || i.src || '').split('?')[0];
          return !(i.naturalWidth > 0 && fetched.has(src));
        });
        return { total: v.length, pending: pending.length, missing: pending.slice(0, 4).map((i) => (i.currentSrc || i.src || '').split('/').pop()) };
      })()`,
    )
    if (last.total > 0 && last.pending === 0) {
      // 强制解码一次，量出"剩余解码耗时"（已解码则为 ~0）
      const decode = await evalJs(
        c,
        `(async () => {
          const v = [...document.images].filter((i) => i.getClientRects().length > 0);
          const t0 = performance.now();
          await Promise.all(v.map((i) => i.decode().catch(() => 0)));
          return { ms: +(performance.now() - t0).toFixed(1), count: v.length };
        })()`,
      )
      return { ready: true, ms: Date.now() - started, images: last.total, decodeMs: decode.ms }
    }
    await sleep(120)
  }
  return { ready: false, ms: Date.now() - started, pending: last.pending, missing: last.missing }
}

const clickText = (c, re) =>
  evalJs(
    c,
    `(() => { const b = [...document.querySelectorAll('button')].find((e) => ${re}.test((e.textContent || '').trim()) && !e.disabled); if (!b) return false; b.click(); return true; })()`,
  )

const setInput = (c, selector, value) =>
  evalJs(
    c,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`,
  )

const statsSnapshot = async () => {
  const r = await fetch(STATS, { signal: AbortSignal.timeout(10000) })
  const j = await r.json()
  return { count: j.count, bytes: j.bytes, entries: j.entries }
}

const displayProbe = (c) =>
  evalJs(
    c,
    `(() => {
      const out = [];
      for (const el of document.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || r.bottom < -2000) continue;
        const cs = getComputedStyle(el);
        const bg = cs.backgroundImage;
        if (el.tagName === 'IMG' && el.currentSrc) {
          out.push({ kind: 'img', src: el.currentSrc, cssW: Math.round(r.width), cssH: Math.round(r.height), naturalW: el.naturalWidth, naturalH: el.naturalHeight });
        } else if (bg && bg !== 'none' && bg.includes('/assets/')) {
          const m = bg.match(/url\\("?([^")]+)"?\\)/g) || [];
          for (const u of m) out.push({ kind: 'bg', src: u.replace(/url\\("?|"?\\)/g, ''), cssW: Math.round(r.width), cssH: Math.round(r.height), naturalW: null, naturalH: null, sel: el.className && el.className.toString().slice(0, 40) });
        }
      }
      const seen = new Set(); const uniq = [];
      for (const o of out) { const k = o.src + '|' + o.cssW + 'x' + o.cssH; if (!seen.has(k)) { seen.add(k); uniq.push(o); } }
      return uniq;
    })()`,
  )

const pageMetrics = (c) =>
  evalJs(
    c,
    `(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const hub = window.__hub || { lcp: [], lt: [], fcp: null };
      const imgs = [...document.images];
      const visible = imgs.filter((i) => i.getClientRects().length > 0);
      const res = performance.getEntriesByType('resource');
      const paint = performance.getEntriesByType('paint');
      const fcpEntry = paint.find((p) => p.name === 'first-contentful-paint');
      return {
        fcp: hub.fcp ?? (fcpEntry ? fcpEntry.startTime : null),
        lcp: hub.lcp.length ? Math.max(...hub.lcp.map((e) => e.t)) : null,
        lcpElement: hub.lcp.length ? hub.lcp[hub.lcp.length - 1] : null,
        dcl: nav ? nav.domContentLoadedEventEnd : null,
        load: nav ? nav.loadEventEnd : null,
        ttfb: nav ? nav.responseStart : null,
        rootMountedAt: hub.rootAt ?? null,
        domNodes: document.getElementsByTagName('*').length,
        longTaskCount: hub.lt.length,
        longTaskTotal: hub.lt.reduce((s, e) => s + e.d, 0),
        // TBT：长任务超出 50ms 的部分累加，作为主线程阻塞量与"可交互"的代理指标
        tbt: hub.lt.reduce((s, e) => s + Math.max(0, e.d - 50), 0),
        imageTotal: imgs.length,
        imageVisible: visible.length,
        imageReady: visible.filter((i) => i.naturalWidth > 0).length,
        decodedBytesEstimate: visible.reduce((s, i) => s + i.naturalWidth * i.naturalHeight * 4, 0),
        resourceCount: res.length,
        text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 100),
      };
    })()`,
  )

const perfMetrics = async (c) => {
  const r = await c.S('Performance.getMetrics')
  const map = Object.fromEntries(r.metrics.map((m) => [m.name, m.value]))
  return {
    TaskDuration: +(map.TaskDuration || 0).toFixed(3),
    ScriptDuration: +(map.ScriptDuration || 0).toFixed(3),
    LayoutDuration: +(map.LayoutDuration || 0).toFixed(3),
    RecalcStyleDuration: +(map.RecalcStyleDuration || 0).toFixed(3),
    JSHeapUsedSize: Math.round(map.JSHeapUsedSize || 0),
    Nodes: map.Nodes,
  }
}

// ── 主流程 ───────────────────────────────────────────────────────────────
const FRESH = argv.freshResume === 'true'
const FRESH_ONLY = argv.freshOnly === 'true'
const browsers = [await launchBrowser('a'), await launchBrowser('b')]
const A = await openClient(browsers[0], 'host')
const B = await openClient(browsers[1], 'guest')
// 第三个独立实例：仅携带 sessionToken 的"真冷启动恢复"（新设备/清缓存场景）
let C = null
if (FRESH) {
  browsers.push(await launchBrowser('c'))
  C = await openClient(browsers[2], 'fresh')
  // 阻断 sw.js：模拟"首次访问时 Service Worker 尚未生效"的真实首载路径，
  // 否则预热访问会让 SW 接管，后续 reload 由 SW 供包、无法测到真实冷启动。
  await C.S('Network.setBlockedURLs', { urls: ['*sw.js'] })
}
const TAG = argv.tag || 'run'
const result = { url: BASE_URL, profile: profileName, net: netName, tag: TAG, netParams: NET, cpuSlow, states: {} }
const CAP = netName === 'slow' ? 240000 : 60000

async function goto(c, url, settleMs) {
  const loaded = new Promise((res) => c.loadWaiters.push(res))
  await c.S('Page.navigate', { url })
  await Promise.race([loaded, sleep(CAP)])
  await sleep(settleMs)
}

async function stateOf(c, label, extra = {}) {
  const s = await statsSnapshot()
  const m = await pageMetrics(c)
  const p = await perfMetrics(c)
  const d = await displayProbe(c).catch(() => [])
  return { ...extra, wallNow: Date.now(), metrics: m, perf: p, display: d, viewport: { w: P.width, h: P.height, dpr: P.dpr }, originBytesAtSnapshot: s.bytes, originRequestsAtSnapshot: s.count }
}

try {
  await fetch(`${STATS}/reset`, { signal: AbortSignal.timeout(5000) })

  // ⓪ 冷缓存证明：全新 profile 下首屏必须真正回源（transferSize>0），且无 SW 缓存
  await goto(A, BASE_URL, 1500)
  const homeReady = await waitImagesPainted(A, 30000)
  // 冷启动证明：导航必须有真实网络传输（transferSize>0），且 sw.js 是本次会话首次抓取。
  // 不能要求 window.__hub.cacheStorage 为空：SW 在 load 事件时注册并 clients.claim()，
  // 数秒后 CacheStorage 已非空，属正常冷启动过程，不代表热缓存。
  result.coldProof = await evalJs(
    A,
    `(async () => {
      const nav = performance.getEntriesByType('navigation')[0];
      const res = performance.getEntriesByType('resource');
      const swEntry = res.find((entry) => entry.name.endsWith('/sw.js'));
      const jsEntry = res.find((entry) => entry.name.indexOf('/assets/index-') !== -1 && entry.name.slice(-3) === '.js');
      let cacheKeys = [];
      try { cacheKeys = await caches.keys(); } catch (e) { cacheKeys = ['unavailable']; }
      return {
        navigationTransferSize: nav ? nav.transferSize : null,
        navigationEncodedBodySize: nav ? nav.encodedBodySize : null,
        bundleTransferSize: jsEntry ? jsEntry.transferSize : null,
        swEntrySeen: Boolean(swEntry),
        swControllerNow: !!navigator.serviceWorker.controller,
        cacheStorageKeys: cacheKeys,
        disposition: nav && nav.transferSize > 0 ? 'network' : 'cache-hit',
        ua: navigator.userAgent,
      };
    })()`,
  )
  if (result.coldProof.disposition !== 'network') throw new Error(`首屏不是网络命中：${JSON.stringify(result.coldProof)}`)
  // 冷启动前提：/ 与主 JS 都必须是网络传输（transferSize>0），且主 JS 命中不到 HTTP 缓存。
  // sw.js 的抓取发生在 Service Worker 上下文，不进入页面 Resource Timing，因此不以其为判据；
  // profile 每次新建（mkdtemp）本身已保证无历史 SW/CacheStorage。
  if (!(result.coldProof.bundleTransferSize > 0)) throw new Error(`主 JS 非网络传输，冷启动前提不成立：${JSON.stringify(result.coldProof)}`)

  result.states.home = await stateOf(A, 'home', { imagesReady: homeReady.ready, imageReadyMs: homeReady.ms, decodeMs: homeReady.decodeMs })
  await shot(A, join(outDir, '1-home-host.png'))
  const baseBytes = result.states.home.originBytesAtSnapshot

  // ② 房主建房 → 大厅（首屏图片最集中的状态）
  await setInput(A, 'input[placeholder^="输入"]', 'alpha-棋')
  await sleep(250)
  const tLobby = Date.now()
  await clickText(A, /创建房间/)
  const lobbyText = await waitFor(A, (t) => /房间码\s*[2-9A-HJ-KM-NP-Z]{6}/.test(t), CAP, 'lobby')
  const lobbyImg = await waitImagesPainted(A, CAP)
  const code = (lobbyText.text.match(/房间码\s*([2-9A-HJ-KM-NP-Z]{6})/) || [])[1]
  result.roomCode = code
  result.states.lobby = await stateOf(A, 'lobby', {
    reachedLobby: lobbyText.ok,
    msToText: lobbyText.ms,
    imagesReady: lobbyImg.ready,
    imageReadyMs: lobbyImg.ms,
    decodeMs: lobbyImg.decodeMs,
    imagesVisible: lobbyImg.images,
    wallMs: Date.now() - tLobby,
  })
  await shot(A, join(outDir, '2-lobby-host.png'))

  // ③ 客机冷启动 + 加入
  await goto(B, BASE_URL, 1500)
  await waitImagesPainted(B, 30000)
  result.states.guestHome = await stateOf(B)
  const tJoin = Date.now()
  await setInput(B, 'input[placeholder^="输入"]', 'bravo-牌')
  await sleep(150)
  await setInput(B, '.code-input', code)
  await sleep(250)
  await clickText(B, /加入房间/)
  const joinText = await waitFor(B, (t) => t.includes(code), CAP, 'join')
  const joinImg = await waitImagesPainted(B, CAP)
  result.states.guestLobby = await stateOf(B, 'guestLobby', {
    joined: joinText.ok,
    msToText: joinText.ms,
    imagesReady: joinImg.ready,
    imageReadyMs: joinImg.ms,
    decodeMs: joinImg.decodeMs,
    imagesVisible: joinImg.images,
    wallMs: Date.now() - tJoin,
  })
  await shot(B, join(outDir, '2-lobby-guest.png'))

  // ④ 选角
  await evalJs(A, `(() => { const b = [...document.querySelectorAll('.character-picker button')].find((e) => !e.disabled); if (!b) return false; b.click(); return true; })()`)
  const charImg = await waitImagesPainted(A, CAP)
  result.states.character = await stateOf(A, 'character', { imagesReady: charImg.ready, imageReadyMs: charImg.ms, decodeMs: charImg.decodeMs, imagesVisible: charImg.images })
  await shot(A, join(outDir, '3-character-host.png'))

  // ⑤ 双方准备 + 开局
  await clickText(A, /^准备$|准备/)
  await clickText(B, /^准备$|准备/)
  await sleep(900)
  const tStart = Date.now()
  const started = await clickText(A, /开始牌局|开始游戏|开局/)
  if (!started) {
    await sleep(700)
    await clickText(A, /开始牌局|开始游戏|开局/)
  }
  const gameText = await waitFor(A, (t) => /第\s*\d+\s*轮|诡牌酒桌|你的手牌/.test(t), CAP, 'game')
  const gameImg = await waitImagesPainted(A, CAP)
  const guestText = await bodyText(B)
  result.states.game = await stateOf(A, 'game', {
    started: gameText.ok,
    msToBoard: gameText.ms,
    imagesReady: gameImg.ready,
    imageReadyMs: gameImg.ms,
    decodeMs: gameImg.decodeMs,
    imagesVisible: gameImg.images,
    wallMs: Date.now() - tStart,
    guestInGame: /第\s*\d+\s*轮|诡牌酒桌|你的手牌/.test(guestText),
  })
  await shot(A, join(outDir, '4-game-host.png'))
  await shot(B, join(outDir, '4-game-guest.png'))

  // ⑤' 真冷启动恢复（在游戏仍进行时先做，避免被后续自动对局拖到结算）
  // 关键：全新 Chrome 实例 + 不预先加载页面（用 DOMStorage 直接写入 token），
  // 因此这次导航的首次请求就是恢复对局，图片与 SW 均无任何本地缓存。
  if (FRESH && C) {
    const token = await evalJs(B, `localStorage.getItem('bluff-tavern.session-token')`)
    const origin = new globalThis.URL(BASE_URL).origin
    let needWarmup = false
    try {
      await C.S('DOMStorage.setDOMStorageItem', { storageId: { securityOrigin: origin, isLocalStorage: true }, key: 'bluff-tavern.session-token', value: token })
    } catch (error) {
      // 全新 profile 下该 origin 尚未创建存储区域：退化为"先访问一次再写入并刷新"，
      // 此时不计入冷启动指标，改用 --freshResume=warm 标记，仅供排查。
      needWarmup = true
      await C.S('Page.navigate', { url: origin + '/favicon.ico' })
      await sleep(1500)
      await evalJs(C, `localStorage.setItem('bluff-tavern.session-token', ${JSON.stringify(token)}); true`)
    }
    await C.S('Network.clearBrowserCache')
    await evalJs(C, `(async () => { try { const rs = await navigator.serviceWorker.getRegistrations(); await Promise.all(rs.map((r) => r.unregister())); const ks = await caches.keys(); await Promise.all(ks.map((k) => caches.delete(k))); } catch (e) {} return true; })()`).catch(() => null)
    const beforeStats = await statsSnapshot()
    const tFresh = Date.now()
    const freshLoaded = new Promise((res) => C.loadWaiters.push(res))
    void C.S('Page.navigate', { url: BASE_URL })
    // 不等 load：直接从导航发起时刻开始轮询牌桌与图片，计时起点一致
    const freshText = await waitFor(C, (t) => /第\s*\d+\s*轮/.test(t), 120000, 'freshResume')
    const msToBoard = Date.now() - tFresh
    const freshImg = await waitImagesPainted(C, 120000)
    const msImagesPainted = Date.now() - tFresh
    await Promise.race([freshLoaded, sleep(5000)])
    const afterStats = await statsSnapshot()
    const freshEvidence = await evalJs(
      C,
      `(() => {
        const nav = performance.getEntriesByType('navigation')[0] || {};
        const res = performance.getEntriesByType('resource').filter((e) => /\\.(webp|png|avif)$/.test(e.name));
        const net = res.filter((e) => e.transferSize > 0);
        return { images: res.length, fromNetwork: net.length,
          networkBytesInPage: net.reduce((s, e) => s + e.transferSize, 0),
          navTransfer: nav.transferSize || 0, navFromSW: !!nav.workerStart,
          domContentLoaded: nav.domContentLoadedEventEnd || null, loadEvent: nav.loadEventEnd || null,
          swController: !!navigator.serviceWorker.controller };
      })()`,
    )
    result.states.resumeFresh = await stateOf(C, 'resumeFresh', {
      msToBoard,
      msImagesPainted,
      backToGame: freshText.ok,
      imagesReady: freshImg.ready,
      imageReadyMs: freshImg.ms,
      decodeMs: freshImg.decodeMs,
      evidence: { ...freshEvidence, originBytesDuring: afterStats.bytes - beforeStats.bytes, originRequestsDuring: afterStats.count - beforeStats.count },
      warmupUsed: needWarmup,
      wallMs: Date.now() - tFresh,
    })
    await shot(C, join(outDir, '7-resume-fresh.png'))
  }

  // ⑥ 对局中刷新（SW + 内存缓存为热，等价用户第二次打开）
  if (!FRESH_ONLY) {
  const tResume = Date.now()
  await B.S('Page.reload')
  const resumeText = await waitFor(B, (t) => /第\s*\d+\s*轮|诡牌酒桌/.test(t) || /酒馆大厅/.test(t), CAP, 'resume')
  const resumeImg = await waitImagesPainted(B, 30000)
  result.states.resumeWarm = await stateOf(B, 'resumeWarm', {
    landedOnBoard: /第\s*\d+\s*轮|诡牌酒桌/.test(resumeText.text),
    landedOnLobby: /酒馆大厅/.test(resumeText.text),
    msToBoard: resumeText.ms,
    backToGame: /第\s*\d+\s*轮|诡牌酒桌/.test(resumeText.text),
    fellBackToLobby: /酒馆大厅/.test(resumeText.text),
    imagesReady: resumeImg.ready,
    imageReadyMs: resumeImg.ms,
    decodeMs: resumeImg.decodeMs,
    wallMs: Date.now() - tResume,
  })
  await shot(B, join(outDir, '5-resume-warm-guest.png'))

  // ⑦ 冷缓存刷新：清 HTTP 缓存 + 注销 SW + 清 Cache Storage，但保留 sessionToken
  await B.S('Network.clearBrowserCache')
  await evalJs(B, `(async () => { try { const rs = await navigator.serviceWorker.getRegistrations(); await Promise.all(rs.map((r) => r.unregister())); const ks = await caches.keys(); await Promise.all(ks.map((k) => caches.delete(k))); } catch (e) {} return true; })()`)
  const tResumeCold = Date.now()
  await B.S('Page.reload')
  const coldText = await waitFor(B, (t) => /第\s*\d+\s*轮|诡牌酒桌/.test(t) || /酒馆大厅/.test(t), CAP, 'resumeCold')
  const coldImg = await waitImagesPainted(B, CAP)
  // 冷刷新证据：区分"网络真实抓取"与"浏览器缓存命中"
  const coldEvidence = await evalJs(
    B,
    `(() => {
      const res = performance.getEntriesByType('resource').filter((e) => /\\.(webp|png|avif)$/.test(e.name));
      const network = res.filter((e) => e.transferSize > 0);
      return {
        images: res.length,
        fromNetwork: network.length,
        fromCache: res.length - network.length,
        networkBytes: network.reduce((s, e) => s + e.transferSize, 0),
        navTransfer: (performance.getEntriesByType('navigation')[0] || {}).transferSize || 0,
      };
    })()`,
  )
  result.states.resumeCold = await stateOf(B, 'resumeCold', {
    msToBoard: coldText.ms,
    backToGame: /第\s*\d+\s*轮|诡牌酒桌/.test(coldText.text),
    fellBackToLobby: /酒馆大厅/.test(coldText.text),
    imagesReady: coldImg.ready,
    imageReadyMs: coldImg.ms,
    decodeMs: coldImg.decodeMs,
    evidence: coldEvidence,
    wallMs: Date.now() - tResumeCold,
  })
  await shot(B, join(outDir, '6-resume-cold-guest.png'))
  }

  const final = await statsSnapshot()
  result.origin = { bytes: final.bytes, requests: final.count, homeBytes: baseBytes, afterHomeBytes: final.bytes - baseBytes, entries: final.entries }
  result.consoleErrors = [...A.consoleErrors.map((e) => ({ client: 'host', ...e })), ...B.consoleErrors.map((e) => ({ client: 'guest', ...e }))]
  result.cdp = {
    host: { requests: A.requests.length, images: A.requests.filter((r) => r.type === 'Image').length, swServed: A.requests.filter((r) => r.fromServiceWorker).length, failed: A.requests.filter((r) => r.failed).length },
    guest: { requests: B.requests.length, images: B.requests.filter((r) => r.type === 'Image').length, swServed: B.requests.filter((r) => r.fromServiceWorker).length, failed: B.requests.filter((r) => r.failed).length },
  }
  result.requestList = { host: A.requests, guest: B.requests }
  writeFileSync(join(outDir, `${TAG}.json`), JSON.stringify(result, null, 2))

  const pick = (s) => s && { msText: s.msToText, msBoard: s.msToBoard, imgReady: s.imageReadyMs, imgs: s.imagesVisible, fcp: s.metrics?.fcp, lcp: s.metrics?.lcp, dcl: s.metrics?.dcl, heapsMB: s.perf ? +(s.perf.JSHeapUsedSize / 1048576).toFixed(1) : null, lt: s.metrics?.longTaskTotal, backToGame: s.backToGame, fellBack: s.fellBackToLobby }
  console.log(JSON.stringify({ profile: profileName, net: netName, room: code, originBytesTotal: +(final.bytes / 1048576).toFixed(2), afterHomeMB: +((final.bytes - baseBytes) / 1048576).toFixed(2), states: Object.fromEntries(Object.entries(result.states).map(([k, v]) => [k, pick(v)])), cdp: result.cdp, errors: result.consoleErrors.length }, null, 2))
} catch (error) {
  result.error = String(error && error.stack ? error.stack : error)
  writeFileSync(join(outDir, `${TAG}.json`), JSON.stringify(result, null, 2))
  console.error('FAILED', result.error)
} finally {
  browsers.forEach((b) => b.close())
  await sleep(600)
  process.exit(result.error ? 1 : 0)
}
