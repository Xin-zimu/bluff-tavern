// HUB-07.2 功能回归：两个独立 Chrome 客户端跑完整对局链路。
// 覆盖：创建房间 → 加入 → 选角 → 准备 → 开局 → 出牌 → 质疑 → 惩罚 → 淘汰 → 结算
//       → 再来一局 → 对局中刷新恢复
// 断言：无 404/资源加载错误、无第三方域名、无控制台错误、结算与再来一局可用。
//
// usage: node tools/hub07-2/regression.mjs --url=http://127.0.0.1:3200/ --out=docs/hub07-2/evidence/regression-after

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
const outDir = resolve(argv.out || 'docs/hub07-2/evidence/regression')
const maxGameMs = Number(argv.maxGameMs || 600000)
const VIEW = { width: 1440, height: 900, dpr: 1 }
mkdirSync(outDir, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function launch(tag) {
  const profile = mkdtempSync(join(tmpdir(), `hub072-reg-${tag}-`))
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
  for (const d of ['Page', 'Runtime', 'Log', 'Network']) await S(`${d}.enable`)
  await S('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: VIEW.dpr, mobile: false })
  const c = { name, S, sessionId, errors: [], bad404: [], hosts: new Set(), requests: 0, loadWaiters: [] }
  const on = (m, fn) => listeners.set(m, [...(listeners.get(m) || []), fn])
  on('Log.entryAdded', (p, sid) => { if (sid === sessionId && p.entry?.level === 'error') c.errors.push({ text: (p.entry.text || '').slice(0, 200), url: p.entry.url || '' }) })
  on('Runtime.exceptionThrown', (p, sid) => { if (sid === sessionId) c.errors.push({ text: (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').slice(0, 200), url: '' }) })
  on('Network.requestWillBeSent', (p, sid) => {
    if (sid !== sessionId) return
    c.requests += 1
    try { c.hosts.add(new URL(p.request.url).hostname) } catch {}
  })
  on('Network.responseReceived', (p, sid) => {
    if (sid !== sessionId) return
    if (p.response.status >= 400) c.bad404.push({ status: p.response.status, url: p.response.url })
  })
  on('Page.loadEventFired', (p, sid) => {
    if (sid !== sessionId) return
    const waiters = c.loadWaiters.splice(0)
    for (const w of waiters) w()
  })
  return c
}

const evalJs = async (c, expression) => {
  const r = await c.S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(`${c.name}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`)
  return r.result?.value
}
const body = (c) => evalJs(c, `document.body.innerText.replace(/\\s+/g, ' ').trim()`)
const shot = async (c, name) => {
  const { data } = await c.S('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(outDir, name), Buffer.from(data, 'base64'))
}
const setInput = (c, sel, val) => evalJs(c, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(el, ${JSON.stringify(val)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`)
const clickText = (c, re) => evalJs(c, `(() => { const b = [...document.querySelectorAll('button')].find((e) => ${re}.test((e.textContent || '').trim()) && !e.disabled); if (!b) return false; b.click(); return true; })()`)
const clickSel = (c, sel) => evalJs(c, `(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b || b.disabled) return false; b.click(); return true; })()`)

async function waitFor(c, test, timeoutMs, label) {
  const t0 = Date.now()
  let last = ''
  while (Date.now() - t0 < timeoutMs) {
    last = await body(c).catch(() => '')
    if (test(last)) return { ok: true, ms: Date.now() - t0, text: last }
    await sleep(250)
  }
  return { ok: false, ms: Date.now() - t0, text: last, label }
}

const browsers = [await launch('a'), await launch('b')]
const A = await openClient(browsers[0], 'host')
const B = await openClient(browsers[1], 'guest')
const report = { url: BASE, steps: [], counts: { play: 0, challenge: 0, punishment: 0 }, errors: {}, assert: {} }

try {
  // ① 冷启动 + 创建房间
  const goto = async (c) => {
    const loaded = new Promise((res) => c.loadWaiters.push(res))
    await c.S('Page.navigate', { url: BASE })
    await Promise.race([loaded, sleep(45000)])
    await sleep(1200)
  }
  await goto(A)
  await goto(B)
  report.steps.push({ step: '打开首页', ok: true })

  await setInput(A, 'input[placeholder^="输入"]', 'alpha-回归')
  await sleep(200)
  await clickText(A, /创建房间/)
  const lobbyA = await waitFor(A, (t) => /房间码\s*[2-9A-HJ-KM-NP-Z]{6}/.test(t), 30000, 'lobby')
  const code = (lobbyA.text.match(/房间码\s*([2-9A-HJ-KM-NP-Z]{6})/) || [])[1]
  report.roomCode = code
  report.steps.push({ step: '创建房间', ok: Boolean(code), code })
  await shot(A, '01-lobby-host.png')

  await setInput(B, 'input[placeholder^="输入"]', 'bravo-回归')
  await sleep(150)
  await setInput(B, '.code-input', code)
  await sleep(200)
  await clickText(B, /加入房间/)
  const lobbyB = await waitFor(B, (t) => t.includes(code) && /已入席/.test(t), 30000, 'join')
  report.steps.push({ step: '加入房间', ok: lobbyB.ok })
  await shot(B, '02-lobby-guest.png')

  // ② 选角
  const pickA = await evalJs(A, `(() => { const b = [...document.querySelectorAll('.character-picker button')].filter((e) => !e.disabled); if (!b.length) return null; b[0].click(); return (b[0].textContent || '').trim(); })()`)
  await sleep(600)
  const pickB = await evalJs(B, `(() => { const b = [...document.querySelectorAll('.character-picker button')].filter((e) => !e.disabled); if (!b.length) return null; b[b.length - 1].click(); return (b[b.length - 1].textContent || '').trim(); })()`)
  await sleep(600)
  report.steps.push({ step: '角色选择', ok: Boolean(pickA && pickB), picked: [pickA, pickB] })
  await shot(A, '03-character-host.png')

  // ③ 准备 + 开局
  await clickText(A, /准备/)
  await sleep(400)
  await clickText(B, /准备/)
  await sleep(900)
  const readyA = await body(A)
  report.steps.push({ step: '双方准备', ok: /取消准备/.test(readyA) })
  await clickText(A, /开始牌局|开始游戏/)
  const started = await waitFor(A, (t) => /第\s*\d+\s*轮/.test(t), 30000, 'game')
  report.steps.push({ step: '开局', ok: started.ok })
  await shot(A, '04-game-host.png')

  // ④ 对局中刷新恢复（在开局后立刻做，避免与后续自动对局冲突）
  const tResume = Date.now()
  const reloaded = new Promise((res) => B.loadWaiters.push(res))
  await B.S('Page.reload')
  await Promise.race([reloaded, sleep(60000)])
  const resumed = await waitFor(B, (t) => /第\s*\d+\s*轮/.test(t), 60000, 'resume')
  report.steps.push({ step: '对局中刷新恢复', ok: resumed.ok, ms: Date.now() - tResume })
  await shot(B, '05-resume-guest.png')

  // ⑤ 自动对局：A 出牌，B 质疑；直到出现"最终胜者"
  const tGame = Date.now()
  let lastActionAt = { a: 0, b: 0 }
  let sawEliminated = false
  let sawChallenge = false
  let sawPunish = false
  while (Date.now() - tGame < maxGameMs) {
    const [ta, tb] = [await body(A).catch(() => ''), await body(B).catch(() => '')]
    if (/最终胜者/.test(ta) || /最终胜者/.test(tb)) break
    if (/淘汰/.test(ta + tb)) sawEliminated = true
    if (/翻牌：/.test(ta + tb)) sawChallenge = true
    if (/这一发|受罚|扣动扳机/.test(ta + tb)) sawPunish = true

    const now = Date.now()
    // A：轮到自己则选一张牌并出牌
    if (now - lastActionAt.a > 1200 && /你的回合|必须质疑/.test(ta)) {
      if (/必须质疑/.test(ta)) {
        if (await clickText(A, /^质疑上一手$|^质疑！$/)) { report.counts.challenge += 1; lastActionAt.a = now }
      } else {
        const picked = await clickSel(A, '.hand .card:not(:disabled)')
        if (picked) {
          await sleep(120)
          if (await clickText(A, /^出\s*\d*\s*张牌$/)) { report.counts.play += 1; lastActionAt.a = now }
        }
      }
    }
    // B：能质疑就质疑
    if (now - lastActionAt.b > 1200 && /质疑上一手|质疑！/.test(tb)) {
      if (await clickText(B, /^质疑上一手$|^质疑！$/)) { report.counts.challenge += 1; lastActionAt.b = now }
    }
    await sleep(300)
  }
  const finalA = await body(A)
  const over = /最终胜者/.test(finalA)
  report.steps.push({ step: '对局至结算', ok: over, ms: Date.now() - tGame, sawChallenge, sawPunish, sawEliminated })
  report.summaryText = (finalA.match(/淘汰顺序：.*/) || [''])[0].slice(0, 120)
  await shot(A, '06-victory-host.png')
  await shot(B, '07-victory-guest.png')

  // ⑥ 再来一局
  const back = await clickText(A, /再来一局/)
  await sleep(1500)
  const afterRematch = await body(A)
  report.steps.push({ step: '再来一局', ok: back && /已入席|准备就绪|房间码/.test(afterRematch) })
  await shot(A, '08-rematch-host.png')

  // ⑦ 统计
  report.errors = {
    host: A.errors, guest: B.errors,
    bad404: [...A.bad404, ...B.bad404],
    hosts: [...new Set([...A.hosts, ...B.hosts])],
    requests: A.requests + B.requests,
  }
  report.assert = {
    noConsoleError: A.errors.length === 0 && B.errors.length === 0,
    no404: A.bad404.length === 0 && B.bad404.length === 0,
    sameOriginOnly: report.errors.hosts.every((h) => h === '127.0.0.1'),
    playedCards: report.counts.play > 0,
    challenged: report.counts.challenge > 0,
    reachedGameOver: over,
    rematchWorked: report.steps.find((s) => s.step === '再来一局')?.ok === true,
    resumeWorked: report.steps.find((s) => s.step === '对局中刷新恢复')?.ok === true,
  }
  const allPass = Object.values(report.assert).every(Boolean)
  writeFileSync(join(outDir, 'regression.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ room: code, counts: report.counts, steps: report.steps.map((s) => `${s.step}:${s.ok ? 'PASS' : 'FAIL'}`), assert: report.assert, errors: report.errors }, null, 1))
  console.log(allPass ? 'PASS: 全链路回归通过' : 'FAIL: 存在未通过项')
  process.exitCode = allPass ? 0 : 1
} catch (error) {
  report.fatal = String(error?.stack || error)
  writeFileSync(join(outDir, 'regression.json'), JSON.stringify(report, null, 2))
  console.error('FATAL', report.fatal)
  process.exitCode = 1
} finally {
  browsers.forEach((b) => b.close())
  await sleep(500)
}
