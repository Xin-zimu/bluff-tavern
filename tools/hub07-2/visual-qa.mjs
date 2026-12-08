// HUB-07.2 视觉验收：改造前/后、同场景、同视口，分别以 DPR1 与 DPR2 抓图。
// 场景：首页 / 大厅（房主、客机）/ 选角后 / 开局 / 出牌后 / 质疑结果 / 淘汰 / 结算 / 再来一局
// 说明：DPR2 用同一 CSS 视口 + deviceScaleFactor=2，用于检查"图片在最大实际显示尺寸下是否糊"。
//
// usage: node tools/hub07-2/visual-qa.mjs --url=http://127.0.0.1:3200/ --side=after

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
const BASE = argv.url || 'http://127.0.0.1:3200/'
const side = argv.side || 'after'
const outDir = resolve(argv.out || `docs/hub07-2/evidence/visual/${side}`)
const maxGameMs = Number(argv.maxGameMs || 600000)
const VIEW = { width: 1440, height: 900 }
mkdirSync(outDir, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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
  const send = (m, p = {}, sid) => new Promise((res, rej) => {
    const id = nextId++
    pending.set(id, { res, rej })
    ws.send(JSON.stringify({ id, method: m, params: p, ...(sid ? { sessionId: sid } : {}) }))
  })
  return { send, listeners, close() { try { chrome.kill() } catch {} try { ws.close() } catch {} setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }) } catch {} }, 400) } }
}

async function openClient(browser, name) {
  const { send, listeners } = browser
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const S = (m, p) => send(m, p, sessionId)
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

// 同一场景两档 DPR：DPR2 时 CSS 尺寸不变，仅设备像素翻倍，用于判"最大显示尺寸是否糊"。
async function capturePair(c, scene) {
  const files = []
  for (const dpr of [1, 2]) {
    await c.S('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: dpr, mobile: false })
    await sleep(450)
    const { data } = await c.S('Page.captureScreenshot', { format: 'png' })
    const file = join(outDir, `${scene}-dpr${dpr}.png`)
    writeFileSync(file, Buffer.from(data, 'base64'))
    files.push(file)
  }
  await c.S('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  return files
}

const browsers = [await launch('a'), await launch('b')]
const A = await openClient(browsers[0], 'host')
const B = await openClient(browsers[1], 'guest')
const scenes = []
const goto = async (c) => {
  const loaded = new Promise((res) => c.loadWaiters.push(res))
  await c.S('Page.navigate', { url: BASE })
  await Promise.race([loaded, sleep(45000)])
  await sleep(1500)
}

try {
  await goto(A)
  await goto(B)
  scenes.push({ scene: 'home', files: await capturePair(A, '01-home') })

  await setInput(A, 'input[placeholder^="输入"]', 'alpha-视觉')
  await sleep(200)
  await clickText(A, /创建房间/)
  const l = await waitFor(A, (t) => /房间码\s*[2-9A-HJ-KM-NP-Z]{6}/.test(t), 30000)
  const code = (l.text.match(/房间码\s*([2-9A-HJ-KM-NP-Z]{6})/) || [])[1]
  await waitFor(A, () => true, 800)
  scenes.push({ scene: 'lobby-host', files: await capturePair(A, '02-lobby-host') })

  await setInput(B, 'input[placeholder^="输入"]', 'bravo-视觉')
  await sleep(120)
  await setInput(B, '.code-input', code)
  await sleep(180)
  await clickText(B, /加入房间/)
  await waitFor(B, (t) => t.includes(code) && /已入席/.test(t), 30000)
  await sleep(600)
  scenes.push({ scene: 'join-guest', files: await capturePair(B, '03-lobby-guest') })

  await evalJs(A, `(() => { const b = [...document.querySelectorAll('.character-picker button')].filter((e) => !e.disabled); if (b[0]) b[0].click(); })()`)
  await sleep(700)
  scenes.push({ scene: 'character', files: await capturePair(A, '04-character') })

  await clickText(A, /准备/)
  await sleep(300)
  await clickText(B, /准备/)
  await sleep(800)
  await clickText(A, /开始牌局|开始游戏/)
  await waitFor(A, (t) => /第\s*\d+\s*轮/.test(t), 30000)
  await sleep(1200)
  scenes.push({ scene: 'game-start', files: await capturePair(A, '05-game-start') })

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
      scenes.push({ scene: 'play-cards', files: await capturePair(A, '06-play-cards') })
      shotPlay = true
    }
    if (!shotChallenge && /翻牌：/.test(ta + tb)) {
      scenes.push({ scene: 'challenge-result', files: await capturePair(A, '07-challenge-result') })
      shotChallenge = true
    }
    if (!shotEliminated && /已淘汰|淘汰顺序/.test(ta + tb)) {
      scenes.push({ scene: 'eliminated', files: await capturePair(A, '08-eliminated') })
      shotEliminated = true
    }
    if (/最终胜者/.test(ta)) {
      await sleep(900)
      scenes.push({ scene: 'victory', files: await capturePair(A, '09-victory') })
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

  await clickText(A, /再来一局/)
  await sleep(1600)
  scenes.push({ scene: 'rematch', files: await capturePair(A, '10-rematch') })

  writeFileSync(join(outDir, 'scenes.json'), JSON.stringify({ side, url: BASE, room: code, viewport: VIEW, scenes, errors: [...A.errors, ...B.errors] }, null, 2))
  console.log(JSON.stringify({ side, room: code, scenes: scenes.map((s) => s.scene), errors: [...A.errors, ...B.errors].length }, null, 1))
  process.exitCode = scenes.length >= 8 ? 0 : 1
} catch (error) {
  writeFileSync(join(outDir, 'scenes.json'), JSON.stringify({ side, url: BASE, scenes, fatal: String(error?.stack || error) }, null, 2))
  console.error('FATAL', String(error?.stack || error).slice(0, 400))
  process.exitCode = 1
} finally {
  browsers.forEach((b) => b.close())
  await sleep(500)
}
