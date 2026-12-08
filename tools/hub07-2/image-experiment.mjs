// HUB-07.2 图片转码实验与优化变体构建（sharp / libvips）。
//
// 四种模式：
//   inventory  生成全量资源清单（体积、像素、透明、哈希、显示尺寸、目标尺寸、建议）
//   probe      代表性素材的 WebP / AVIF 多参数对比（含对比样张）
//   convert    按目标尺寸全量转码，输出体积统计
//   variant    复制 dist → 替换为 WebP 并改写引用，形成可 A/B 的优化变体（不动源码）
//
// sharp 不在应用依赖内：用 HUB072_SHARP 指向本地实验目录的 sharp，或放在 node_modules。
// usage: HUB072_SHARP=D:/.../.hub072-tools/node_modules/sharp node tools/hub07-2/image-experiment.mjs --mode=inventory

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const sharp = require(process.env.HUB072_SHARP || 'sharp')

const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=')
    return [k, v.join('=') || true]
  }),
)
const MODE = argv.mode || 'inventory'
const SRC = resolve(argv.src || 'apps/web/public')
const OUT = resolve(argv.out || '.hub072-tools/out')
const DIST = resolve(argv.dist || 'apps/web/dist')
const VARIANT = resolve(argv.variant || '.hub072-tools/variant-webp')
mkdirSync(OUT, { recursive: true })

// 每张素材的显示上下文与目标像素（依据 CSS 实测 + 设备像素比）
const SPEC = {
  'assets/backgrounds/bg_01_tavern_v1.png': { kind: 'background', maxW: null, maxH: null, dpr: 2, since: 'body / .app-shell / 错误页 cover 全屏' },
  'assets/backgrounds/bg_lobby.png': { kind: 'background', maxW: null, maxH: null, dpr: 2, since: '.app-shell--lobby cover 全屏' },
  'assets/backgrounds/bg_victory.png': { kind: 'background', maxW: null, maxH: null, dpr: 2, since: '.app-shell--victory cover 全屏' },
  'assets/cards/card_back.png': { kind: 'card', maxW: 330, maxH: 500, dpr: 3, since: '牌背 76×118 CSS（牌堆/发牌动画/reveal 背面）' },
  'assets/cards/joker.png': { kind: 'card', maxW: 330, maxH: 500, dpr: 3, since: 'Joker 牌面物件 cover 76×118' },
  'assets/textures/dark_walnut_table.png': { kind: 'texture', maxW: 800, maxH: 800, dpr: 2, since: '桌面平铺 background-size 360–420px' },
  'assets/effects/challenge_burst.png': { kind: 'effect', maxW: 520, maxH: 520, dpr: 2, since: '质疑结果 156% 容器内 contain（约 243×162）' },
  'assets/effects/victory_particles.png': { kind: 'effect', maxW: 600, maxH: 600, dpr: 2, since: '胜者光环 ≤280px 圆' },
  'assets/cinematics/revolver_side_v1.png': { kind: 'cinematic', maxW: 1100, maxH: 1100, dpr: 2, since: '.revolver-stage ≤470×235 CSS' },
  'assets/cinematics/muzzle_flash_smoke_v1.png': { kind: 'cinematic', maxW: 420, maxH: 420, dpr: 2, since: '枪口闪光 38%×48% of 470' },
  'assets/ui/game_emblem.png': { kind: 'ui', maxW: 560, maxH: 560, dpr: 2, since: '.emblem 260×144' },
  'assets/ui/room_code_plaque.png': { kind: 'ui', maxW: 640, maxH: 640, dpr: 2, since: '.room-sign 300×142' },
  'assets/ui/play_button_plate.png': { kind: 'ui', maxW: 700, maxH: 700, dpr: 2, since: '按钮底板 300×60，background-size 100% 100%' },
  'assets/ui/challenge_button_plate.png': { kind: 'ui', maxW: 700, maxH: 700, dpr: 2, since: '质疑按钮底板 300×60' },
  'assets/ui/portrait_frame_final.png': { kind: 'ui', maxW: 288, maxH: 288, dpr: 3, since: '头像框 52–68px 盒 + 7% inset' },
  'assets/ui/portrait_frame_active.png': { kind: 'ui', maxW: 288, maxH: 288, dpr: 3, since: '当前回合头像框 68px' },
  'assets/ui/portrait_frame_eliminated.png': { kind: 'ui', maxW: 288, maxH: 288, dpr: 3, since: '淘汰头像框 68px' },
}
const CHARS = ['wolf', 'fox', 'bear', 'rabbit', 'cat', 'raccoon', 'frog', 'panda']
for (const c of CHARS) {
  SPEC[`assets/characters/${c}/idle.png`] = { kind: 'char_idle', maxW: 344, maxH: 344, dpr: 3, since: '选角 82px / 大厅头像 43px / 对局头像 56px' }
  SPEC[`assets/characters/${c}/eliminated.png`] = { kind: 'char_eliminated', maxW: 288, maxH: 288, dpr: 3, since: '对局/结算头像 68px' }
  SPEC[`assets/characters/${c}/victory.png`] = { kind: 'char_victory', maxW: 560, maxH: 560, dpr: 2, since: '结算立绘 clamp(156,30vw,244) 盒' }
}
for (const i of ['spyglass', 'swap_glove', 'wax_seal', 'wooden_mug', 'pocket_watch']) {
  SPEC[`assets/items/${i}.png`] = { kind: 'item', maxW: 200, maxH: 200, dpr: 3, since: '道具图标 58px' }
}

const WEBP_Q = [95, 90, 85, 80, 75, 70]
const AVIF_Q = [70, 60, 50, 40, 32]
const SAMPLES = [
  'assets/characters/wolf/idle.png',
  'assets/characters/cat/victory.png',
  'assets/cards/joker.png',
  'assets/backgrounds/bg_01_tavern_v1.png',
  'assets/ui/room_code_plaque.png',
  'assets/items/spyglass.png',
]

const REF_SOURCES = ['apps/web/src/art.ts', 'apps/web/src/styles.css', 'apps/web/src/screens/GameScreen.tsx', 'apps/web/src/screens/LobbyScreen.tsx', 'apps/web/src/screens/HomeScreen.tsx', 'apps/web/src/components/CinematicLayer.tsx']

function walk(dir, base = dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) out.push(...walk(p, base))
    else out.push(relative(base, p).split(sep).join('/'))
  }
  return out
}

function refsFor(rel, sources) {
  const url = '/' + rel
  const name = rel.split('/').pop()
  const hits = []
  for (const [file, text] of sources) {
    const lines = text.split('\n')
    lines.forEach((line, i) => {
      if (line.includes(url) || (line.includes(name) && /assets\//.test(line))) hits.push({ file, line: i + 1 })
    })
  }
  if (/characters\//.test(rel)) {
    const mood = rel.split('/').pop().replace('.png', '')
    for (const [file, text] of sources) {
      if (text.includes('characterImage') && (mood === 'idle' || text.includes(`'${mood}'`))) hits.push({ file, line: 'dynamic' })
      if (mood === 'idle' && text.includes('CHARACTER_ART')) hits.push({ file, line: 'CHARACTER_ART' })
    }
  }
  return hits
}

function inlinedText() {
  const items = []
  for (const f of REF_SOURCES) {
    if (existsSync(resolve(f))) items.push([f, readFileSync(resolve(f), 'utf8')])
  }
  return items
}

async function inventory() {
  const files = walk(join(SRC, 'assets'), SRC).filter((f) => f.toLowerCase().endsWith('.png'))
  const sources = inlinedText()
  const rows = []
  for (const rel of files.sort()) {
    const p = join(SRC, rel)
    const meta = await sharp(p).metadata()
    const bytes = statSync(p).size
    const spec = SPEC[rel] || {}
    const hasAlpha = Boolean(meta.hasAlpha)
    const bbox = null
    const sha = createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16)
    rows.push({
      path: rel,
      bytes,
      w: meta.width,
      h: meta.height,
      megapixels: +((meta.width * meta.height) / 1e6).toFixed(2),
      format: meta.format,
      alpha: hasAlpha,
      trimBox: bbox,
      kind: spec.kind || 'other',
      display: spec.since || '',
      dpr: spec.dpr || null,
      targetW: spec.maxW || null,
      targetH: spec.maxH || null,
      refs: refsFor(rel, sources),
      sha,
    })
  }
  // 重复检测
  const bySha = new Map()
  for (const r of rows) bySha.set(r.sha, [...(bySha.get(r.sha) || []), r.path])
  const duplicates = [...bySha.values()].filter((v) => v.length > 1)
  const referenced = new Set()
  for (const r of rows) if (r.refs.length) referenced.add(r.path)
  const summary = {
    count: rows.length,
    totalBytes: rows.reduce((s, r) => s + r.bytes, 0),
    duplicates,
    unreferenced: rows.filter((r) => !r.refs.length).map((r) => r.path),
    allSameMegapixels: [...new Set(rows.map((r) => r.megapixels))],
  }
  writeFileSync(join(OUT, 'inventory.json'), JSON.stringify({ summary, rows }, null, 1))
  console.log(JSON.stringify(summary, null, 1))
  for (const r of rows.sort((a, b) => b.bytes - a.bytes)) {
    console.log(`${(r.bytes / 1048576).toFixed(2)}MB ${r.w}x${r.h} a=${r.alpha ? 1 : 0} ${r.path}  -> ${r.targetW || r.w}x${r.targetH || r.h} refs=${r.refs.length}`)
  }
}

async function probe() {
  const rows = []
  for (const rel of SAMPLES) {
    const p = join(SRC, rel)
    const spec = SPEC[rel]
    const orig = statSync(p).size
    const meta = await sharp(p).metadata()
    const base = sharp(p).resize({ width: spec.maxW || undefined, height: spec.maxH || undefined, fit: 'inside', kernel: 'lanczos3' })
    const { data, info } = await base.png().toBuffer({ resolveWithObject: true })
    const entry = { path: rel, originBytes: orig, originW: meta.width, originH: meta.height, targetW: info.width, targetH: info.height, variants: [] }
    for (const q of WEBP_Q) {
      const buf = await sharp(data).webp({ quality: q, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer()
      entry.variants.push({ fmt: 'webp', q, bytes: buf.length, ratio: +(orig / buf.length).toFixed(1) })
    }
    const lossless = await sharp(data).webp({ lossless: true, effort: 6 }).toBuffer()
    entry.variants.push({ fmt: 'webp-lossless', q: 'll', bytes: lossless.length, ratio: +(orig / lossless.length).toFixed(1) })
    for (const q of AVIF_Q) {
      const buf = await sharp(data).avif({ quality: q, effort: 4 }).toBuffer()
      entry.variants.push({ fmt: 'avif', q, bytes: buf.length, ratio: +(orig / buf.length).toFixed(1) })
    }
    const pngBuf = await sharp(data).png({ compressionLevel: 9, palette: false }).toBuffer()
    entry.variants.push({ fmt: 'png', q: null, bytes: pngBuf.length, ratio: +(orig / pngBuf.length).toFixed(1) })
    const pngPal = await sharp(data).png({ compressionLevel: 9, palette: true, quality: 90 }).toBuffer()
    entry.variants.push({ fmt: 'png-palette', q: 90, bytes: pngPal.length, ratio: +(orig / pngPal.length).toFixed(1) })
    rows.push(entry)

    // 对比样张目录：原图(缩放后) / webp / avif
    const sampleDir = join(OUT, 'samples', rel.replace('assets/', '').replace(/\.png$/, ''))
    mkdirSync(sampleDir, { recursive: true })
    writeFileSync(join(sampleDir, `original-${info.width}x${info.height}.png`), data)
    for (const [label, q] of [['webp-q95', 95], ['webp-q90', 90], ['webp-q80', 80], ['webp-q75', 75], ['webp-q70', 70]]) {
      writeFileSync(join(sampleDir, `${label}.webp`), await sharp(data).webp({ quality: q, alphaQuality: 100, effort: 6 }).toBuffer())
    }
    for (const [label, q] of [['avif-q60', 60], ['avif-q50', 50], ['avif-q40', 40]]) {
      writeFileSync(join(sampleDir, `${label}.avif`), await sharp(data).avif({ quality: q, effort: 4 }).toBuffer())
    }
  }
  writeFileSync(join(OUT, 'probe.json'), JSON.stringify(rows, null, 1))
  for (const e of rows) {
    const pick = (fmt, q = null) => e.variants.find((v) => v.fmt === fmt && v.q === q)
    const n = (b) => (b / 1024).toFixed(1) + 'KB'
    console.log(
      `${e.path} ${(e.originBytes / 1048576).toFixed(2)}MB ${e.originW}x${e.originH} -> ${e.targetW}x${e.targetH} | png ${n(pick('png').bytes)} | webp90 ${n(pick('webp', 90).bytes)} | webp80 ${n(pick('webp', 80).bytes)} | webp75 ${n(pick('webp', 75).bytes)} | avif60 ${n(pick('avif', 60).bytes)} | avif50 ${n(pick('avif', 50).bytes)} | avif40 ${n(pick('avif', 40).bytes)}`,
    )
  }
}

const FULL_Q = { webp: 82, avif: 50 }

async function convert() {
  const files = walk(join(SRC, 'assets'), SRC).filter((f) => f.toLowerCase().endsWith('.png'))
  const stats = []
  for (const rel of files.sort()) {
    const spec = SPEC[rel] || {}
    const p = join(SRC, rel)
    const orig = statSync(p).size
    const base = await sharp(p).resize({ width: spec.maxW || undefined, height: spec.maxH || undefined, fit: 'inside', kernel: 'lanczos3' }).toBuffer()
    const meta = await sharp(base).metadata()
    const webp = await sharp(base).webp({ quality: FULL_Q.webp, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer()
    const avif = await sharp(base).avif({ quality: FULL_Q.avif, effort: 4 }).toBuffer()
    const stamp = { path: rel, originBytes: orig, w: meta.width, h: meta.height, webpBytes: webp.length, avifBytes: avif.length }
    stats.push(stamp)
    const outWebp = join(OUT, 'webp', rel).replace(/\.png$/, '.webp')
    const outAvif = join(OUT, 'avif', rel).replace(/\.png$/, '.avif')
    mkdirSync(dirname(outWebp), { recursive: true })
    mkdirSync(dirname(outAvif), { recursive: true })
    writeFileSync(outWebp, webp)
    writeFileSync(outAvif, avif)
  }
  const totals = {
    origin: stats.reduce((s, x) => s + x.originBytes, 0),
    webp: stats.reduce((s, x) => s + x.webpBytes, 0),
    avif: stats.reduce((s, x) => s + x.avifBytes, 0),
    count: stats.length,
  }
  totals.webpRatio = +(totals.origin / totals.webp).toFixed(2)
  totals.avifRatio = +(totals.origin / totals.avif).toFixed(2)
  writeFileSync(join(OUT, 'convert-stats.json'), JSON.stringify({ totals, stats }, null, 1))
  console.log(JSON.stringify({ totals, MB: { origin: +(totals.origin / 1048576).toFixed(2), webp: +(totals.webp / 1048576).toFixed(2), avif: +(totals.avif / 1048576).toFixed(2) } }, null, 1))
}

async function variant() {
  rmSync(VARIANT, { recursive: true, force: true })
  // 1. 复制 dist
  const files = walk(DIST)
  for (const rel of files) {
    const dst = join(VARIANT, rel)
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(join(DIST, rel), dst)
  }
  // 2. 生成 WebP 并替换 PNG
  const pngs = files.filter((f) => f.toLowerCase().endsWith('.png') && f.startsWith('assets' + sep) === false ? f.startsWith('assets/') : true)
  const converted = []
  for (const rel of files.filter((f) => f.endsWith('.png') && f.startsWith('assets/'))) {
    const spec = SPEC[rel] || {}
    const base = await sharp(join(DIST, rel)).resize({ width: spec.maxW || undefined, height: spec.maxH || undefined, fit: 'inside', kernel: 'lanczos3' }).toBuffer()
    const webp = await sharp(base).webp({ quality: FULL_Q.webp, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer()
    const outRel = rel.replace(/\.png$/, '.webp')
    writeFileSync(join(VARIANT, outRel), webp)
    rmSync(join(VARIANT, rel))
    converted.push({ from: rel, to: outRel, pngBytes: statSync(join(DIST, rel)).size, webpBytes: webp.length })
  }
  // 3. 改写 JS/CSS 中的 .png 引用
  const patched = []
  for (const rel of files.filter((f) => /^assets\/index-.*\.(js|css)$/.test(f))) {
    const p = join(VARIANT, rel)
    let text = readFileSync(p, 'utf8')
    const before = (text.match(/\.png/g) || []).length
    text = text.replace(/\.png/g, '.webp')
    writeFileSync(p, text)
    patched.push({ file: rel, replaced: before })
  }
  const totals = converted.reduce((s, c) => ({ png: s.png + c.pngBytes, webp: s.webp + c.webpBytes }), { png: 0, webp: 0 })
  writeFileSync(join(OUT, 'variant-report.json'), JSON.stringify({ converted, patched, totals }, null, 1))
  console.log(JSON.stringify({ converted: converted.length, patched, totalsMB: { png: +(totals.png / 1048576).toFixed(2), webp: +(totals.webp / 1048576).toFixed(2) } }, null, 1))
}

if (MODE === 'inventory') await inventory()
else if (MODE === 'probe') await probe()
else if (MODE === 'convert') await convert()
else if (MODE === 'variant') await variant()
else throw new Error(`unknown mode ${MODE}`)
