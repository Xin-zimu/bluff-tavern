// HUB-07.2 视觉验收：改造前/后、同场景、同视口，分别以 DPR1 与 DPR2 抓图。
// 场景：首页 / 大厅（房主、客机）/ 选角后 / 开局 / 出牌后 / 质疑结果 / 淘汰 / 结算 / 胜者条幅 / 再来一局
// 说明：DPR2 用同一 CSS 视口 + deviceScaleFactor=2，用于检查"图片在最大实际显示尺寸下是否糊"。
//
// usage: node tools/hub07-2/visual-qa.mjs --url=http://127.0.0.1:3200/ --side=after
//
// 健壮性（2026-12-08 修复）：
// - 每次 CDP 调用都有超时，截图 90 s、普通调用 20 s，避免一次挂死整轮；
// - 每次截图前把中间结果写进 scenes.json，进程被杀也留得下证据；
// - 截图失败会降级（fromSurface=false 重试）并继续，不再让整轮空转；
// - 全局 watchdog 到点强制收尾退出；stdout 每个场景都打一行进度，便于外部轮询。

import { spawn, spawnSync } from 'node:child_process'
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
const BASE = argv.url || 'http://127.0.0.1:3200/'
const side = argv.side || 'after'
const outDir = resolve(argv.out || `docs/hub07-2/evidence/visual/${side}`)
const maxGameMs = Number(argv.maxGameMs || 600000)
const CDP_TIMEOUT = Number(argv.cdpTimeout || 20000)
const SHOT_TIMEOUT = Number(argv.shotTimeout || 90000)
// 只对"静态/可重复"的场景抓 DPR2：游戏中的过场（出牌、质疑、淘汰、结算）每帧都在变，
// 连拍两档 DPR 时间差 2–4 s，抓到的已不是同一画面，算出来的锐度比没有意义。
const DPR2_SCENES = new Set(String(argv.dpr2Scenes || '01-home,02-lobby-host,03-lobby-guest,04-character,05-game-start,09b-victory-banner,10-rematch').split(','))
const VIEW = { width: 1440, height: 900 }
mkdirSync(outDir, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[visual-qa ${new Date().toISOString().slice(11, 19)}]`, ...a)

async function launch(tag) {
  const profile = mkdtempSync(join(tmpdir(), `hub072-qa-${tag}-`))
  const chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--hide-scrollbars',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', `--window-size=${VIEW.width},${VIEW.height}`, 'about:blank',
  ], { stdio: 'ignore' })
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 200 && !existsSync(portFile); i++) await sleep(100)
  const [port, wsPath] = readFileSync(portFile, 'utf8').trim().split('\n')
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let nextId = 1
  const pending = new Map()
  const listeners = new Map()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result)
    } else if (msg.method) for (const fn of listeners.get(msg.method) || []) fn(msg.params, msg.sessionId)
  }
  const send = (m, p = {}, sid, timeoutMs = CDP_TIMEOUT) => new Promise((res, rej) => {
    const id = nextId++
    const timer = setTimeout(() => {
      pending.delete(id)
      rej(new Error(`CDP timeout ${timeoutMs}ms: ${m}`))
    }, timeoutMs)
    pending.set(id, {
      res: (v) => { clearTimeout(timer); res(v) },
      rej: (e) => { clearTimeout(timer); rej(e) },
    })
    try {
      ws.send(JSON.stringify({ id, method: m, params: p, ...(sid ? { sessionId: sid } : {}) }))
    } catch (e) {
      clearTimeout(timer); pending.delete(id); rej(e)
    }
  })
  return {
    send, listeners, pid: chrome.pid,
    close() {
      try { chrome.kill() } catch {}
      try { spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' }) } catch {}
      try { ws.close() } catch {}
      setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }) } catch {} }, 400).unref?.()
    },
  }
}

async function openClient(browser, name) {
  const { send, listeners } = browser
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const S = (m, p, timeoutMs) => send(m, p, sessionId, timeoutMs)
  for (const d of ['Page', 'Runtime', 'Network']) await S(`${d}.enable`)
  const c = { name, S, sessionId, loadWaiters: [], errors: [] }
  const on = (m, fn) => listeners.set(m, [...(listeners.get(m) || []), fn])
  on('Page.loadEventFired', (p, sid) => { if (sid === sessionId) { const w = c.loadWaiters.splice(0); for (const f of w) f() } })
  on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) c.errors.push((p.exceptionDetails?.exception?.description || '').slice(0, 160)) })
  await S('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false })
  return c
}

const evalJs = async (c, expression) => {
  const r = await c.S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(`${c.name}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`)
  return r.result?.value
}
const body = (c) => evalJs(c, `document.body.innerText.replace(/\\s+/g, ' ').trim()`)
const setInput = (c, sel, val) => evalJs(c, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(el, ${JSON.stringify(val)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`)
const clickText = (c, re) => evalJs(c, `(() => { const b = [...document.querySelectorAll('button')].find((e) => ${re}.test((e.textContent || '').trim()) && !e.disabled); if (!b) return false; b.click(); return true; })()`)
const clickSel = (c, sel) => evalJs(c, `(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b || b.disabled) return false; b.click(); return true; })()`)

// 等页面动画收敛：大厅面板有入场动画（位移/缩放），动画未结束时前后两次截图
// 会差半个动画帧，整页 SSIM 会被拉低到 0.8 左右，看起来像"画质退化"，其实是没对齐。
async function settle(c, capMs = 2500) {
  try {
    await Promise.race([
      evalJs(c, `(() => {
        const finite = document.getAnimations().filter((a) => {
          try { return a.effect.getComputedTiming().iterations !== Infinity } catch { return false }
        })
        return Promise.all(finite.map((a) => a.finished.catch(() => {}))).then(() => true)
      })()`),
      sleep(capMs),
    ])
  } catch {}
  await sleep(250)
}

async function waitFor(c, test, timeoutMs) {
  const t0 = Date.now()
  let last = ''
  while (Date.now() - t0 < timeoutMs) {
    last = await body(c).catch(() => '')
    if (test(last)) return { ok: true, ms: Date.now() - t0, text: last }
    await sleep(220)
  }
  return { ok: false, ms: Date.now() - t0, text: last }
}

// ---- 截图：每档 DPR 独立超时；失败降级重试；失败不中断整轮 ----
const shotErrors = []

async function captureOne(c, dpr, file) {
  let lastError = 'unknown'
  for (const attempt of [{ fromSurface: true }, { fromSurface: false }]) {
    try {
      await c.S('Emulation.setDeviceMetricsOverride', {
        width: VIEW.width, height: VIEW.height, deviceScaleFactor: dpr, mobile: false,
      }, CDP_TIMEOUT)
      await sleep(500)
      const { data } = await c.S('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: false, optimizeForSpeed: true, ...attempt,
      }, SHOT_TIMEOUT)
      if (!data) throw new Error('empty screenshot data')
      writeFileSync(file, Buffer.from(data, 'base64'))
      return { ok: true, attempt: attempt.fromSurface ? 'surface' : 'renderer' }
    } catch (error) {
      lastError = String(error?.message || error)
      log(`screenshot FAILED dpr${dpr} (${attempt.fromSurface ? 'surface' : 'renderer'}): ${lastError}`)
    }
  }
  return { ok: false, error: lastError }
}

async function capturePair(c, scene) {
  await settle(c)
  const files = []
  const dpis = DPR2_SCENES.has(scene) ? [1, 2] : [1]
  for (const dpr of dpis) {
    const file = join(outDir, `${scene}-dpr${dpr}.png`)
    const r = await captureOne(c, dpr, file)
    if (r.ok) files.push(file)
    else shotErrors.push({ scene, dpr, error: r.error })
  }
  // 复位到 DPR1，避免后续操作在 2x 下变慢
  await c.S('Emulation.setDeviceMetricsOverride', {
    width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
  }, CDP_TIMEOUT).catch(() => {})
  await sleep(250)
  log(`scene ${scene}: ${files.length}/${dpis.length} saved${dpis.length === 1 ? ' (DPR2 skipped: dynamic scene)' : ''}`)
  return files
}

// 每抓完一个场景立刻落盘，进程被杀也留得下证据
const scenes = []
function flushScenes(extra = {}) {
  const payload = { side, url: BASE, viewport: VIEW, scenes, shotErrors, ...extra }
  try { writeFileSync(join(outDir, 'scenes.json'), JSON.stringify(payload, null, 2)) } catch {}
}

const browsers = [await launch('a'), await launch('b')]
const A = await openClient(browsers[0], 'host')
const B = await openClient(browsers[1], 'guest')
const goto = async (c) => {
  const loaded = new Promise((res) => c.loadWaiters.push(res))
  await c.S('Page.navigate', { url: BASE })
  await Promise.race([loaded, sleep(45000)])
  await sleep(1500)
}
const pushScene = async (c, scene, meta) => {
  const files = await capturePair(c, scene)
  scenes.push({ scene, files, at: new Date().toISOString(), ...(meta ? { meta } : {}) })
  flushScenes()
}

let finished = false
const watchdog = setTimeout(async () => {
  if (finished) return
  log('WATCHDOG: 超时强制收尾')
  flushScenes({ watchdog: true })
  browsers.forEach((b) => b.close())
  await sleep(600)
  process.exit(3)
}, maxGameMs + 5 * 60 * 1000)
watchdog.unref?.()

try {
  await goto(A)
  await goto(B)
  await pushScene(A, '01-home')

  await setInput(A, 'input[placeholder^="输入"]', 'alpha-视觉')
  await sleep(200)
  await clickText(A, /创建房间/)
  const l = await waitFor(A, (t) => /房间码\s*[2-9A-HJ-KM-NP-Z]{6}/.test(t), 30000)
  const code = (l.text.match(/房间码\s*([2-9A-HJ-KM-NP-Z]{6})/) || [])[1]
  await waitFor(A, () => true, 800)
  await pushScene(A, '02-lobby-host')

  await setInput(B, 'input[placeholder^="输入"]', 'bravo-视觉')
  await sleep(120)
  await setInput(B, '.code-input', code)
  await sleep(180)
  await clickText(B, /加入房间/)
  await waitFor(B, (t) => t.includes(code) && /已入席/.test(t), 30000)
  await sleep(600)
  await pushScene(B, '03-lobby-guest')

  await evalJs(A, `(() => { const b = [...document.querySelectorAll('.character-picker button')].filter((e) => !e.disabled); if (b[0]) b[0].click(); })()`)
  await sleep(700)
  await pushScene(A, '04-character')
  // 客机也选一个角色：胜者立绘只在"胜者有角色"时渲染，否则 09b 会缺图
  await evalJs(B, `(() => { const b = [...document.querySelectorAll('.character-picker button')].filter((e) => !e.disabled); if (b.length) b[b.length - 1].click(); })()`)
  await sleep(400)

  await clickText(A, /准备/)
  await sleep(300)
  await clickText(B, /准备/)
  await sleep(800)
  await clickText(A, /开始牌局|开始游戏/)
  await waitFor(A, (t) => /第\s*\d+\s*轮/.test(t), 30000)
  await sleep(1200)
  await pushScene(A, '05-game-start')

  // 自动对局：抓"出牌后牌堆"、"质疑结果"、"淘汰"、"结算"
  const t0 = Date.now()
  let shotPlay = false
  let shotChallenge = false
  let shotEliminated = false
  let lastA = 0
  let lastB = 0
  while (Date.now() - t0 < maxGameMs) {
    const ta = await body(A).catch(() => '')
    const tb = await body(B).catch(() => '')
    if (!shotPlay && /已出\s*\d+\s*张|声明/.test(ta)) {
      await sleep(400)
      await pushScene(A, '06-play-cards')
      shotPlay = true
    }
    if (!shotChallenge && /翻牌：/.test(ta + tb)) {
      await pushScene(A, '07-challenge-result')
      shotChallenge = true
    }
    if (!shotEliminated && /已淘汰|淘汰顺序/.test(ta + tb)) {
      await pushScene(A, '08-eliminated')
      shotEliminated = true
    }
    if (/最终胜者/.test(ta)) {
      await sleep(900)
      await pushScene(A, '09-victory')
      // 09b：胜者条幅在首屏下方（1440×900 只露出条幅开头），单独滚过去采一次立绘
      const scrolled = await evalJs(A, `(() => {
        const el = document.querySelector('.victory-portrait')
        if (!el) return { found: false, scrollY: Math.round(window.scrollY) }
        el.scrollIntoView({ block: 'center', inline: 'center' })
        return { found: true, scrollY: Math.round(window.scrollY) }
      })()`)
      await settle(A, 3500)
      const banner = await evalJs(A, `(() => {
        const el = document.querySelector('.victory-portrait')
        if (!el) return { found: false, scrollY: Math.round(window.scrollY) }
        const r = el.getBoundingClientRect()
        const img = el.querySelector('img')
        const frame = 20
        return {
          found: true,
          url: img ? (img.currentSrc || img.src) : '',
          natural: img ? [img.naturalWidth, img.naturalHeight] : [0, 0],
          complete: img ? img.complete : false,
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          fullyVisible: r.x - frame >= 0 && r.y - frame >= 0 && r.x + r.width + frame <= innerWidth && r.y + r.height + frame <= innerHeight,
          scrollY: Math.round(window.scrollY),
          viewport: [innerWidth, innerHeight],
          docHeight: document.documentElement.scrollHeight,
        }
      })()`)
      log('victory-banner', JSON.stringify({ scrolled, banner }))
      await pushScene(A, '09b-victory-banner', { ...banner, scrollRequested: scrolled })
      // 回滚到页顶，避免影响"再来一局"后的大厅取景
      await evalJs(A, `window.scrollTo(0, 0); document.scrollingElement && (document.scrollingElement.scrollTop = 0); true`).catch(() => {})
      break
    }
    const now = Date.now()
    if (now - lastA > 1100 && /你的回合/.test(ta)) {
      if (/必须质疑/.test(ta)) {
        if (await clickText(A, /^质疑上一手$|^质疑！$/)) lastA = now
      } else if (await clickSel(A, '.hand .card:not(:disabled)')) {
        await sleep(120)
        if (await clickText(A, /^出\s*\d*\s*张牌$/)) lastA = now
      }
    }
    if (now - lastB > 1100 && /质疑上一手|质疑！/.test(tb)) {
      if (await clickText(B, /^质疑上一手$|^质疑！$/)) lastB = now
    }
    await sleep(250)
  }
  log(`auto-play loop ended after ${Math.round((Date.now() - t0) / 1000)}s; scenes=${scenes.map((s) => s.scene).join(',')}`)

  await clickText(A, /再来一局/)
  await sleep(1600)
  await pushScene(A, '10-rematch')

  flushScenes({ room: code, errors: [...A.errors, ...B.errors], finished: true })
  console.log(JSON.stringify({ side, room: code, scenes: scenes.map((s) => s.scene), shotErrors, errors: [...A.errors, ...B.errors].length }, null, 1))
  process.exitCode = scenes.length >= 8 ? 0 : 1
} catch (error) {
  flushScenes({ fatal: String(error?.stack || error) })
  console.error('FATAL', String(error?.stack || error).slice(0, 400))
  process.exitCode = 1
} finally {
  finished = true
  clearTimeout(watchdog)
  browsers.forEach((b) => b.close())
  await sleep(500)
  process.exit(process.exitCode || 0)
}
