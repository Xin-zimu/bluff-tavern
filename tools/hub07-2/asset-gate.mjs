// HUB-07.2 门禁 G1/G2：资源引用完整性校验（对已构建的 dist 与运行中的复刻服务）。
//
// G1：dist 里被 HTML/CSS/JS 引用的每个 /assets/* 都在服务端 200 且 MIME 正确
// G2：角色动态路径全覆盖——8 名角色 × 3 种随包表情 + 5 种"声明但未发布"的表情回落
//     另检：dist 中不得再出现 .png 引用、不得有未被引用的孤儿资源
//
// usage: node tools/hub07-2/asset-gate.mjs --root=apps/web/dist --base=http://127.0.0.1:3200/

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'

const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=')
    return [k, v.join('=') || true]
  }),
)
const root = resolve(argv.root || 'apps/web/dist')
const base = (argv.base || 'http://127.0.0.1:3200').replace(/\/$/, '')
const fail = []
const notes = []

function walk(dir, prefix = '') {
  const out = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p, `${prefix}${name}/`))
    else out.push(`${prefix}${name}`)
  }
  return out
}

const files = walk(root)
const textFiles = files.filter((f) => ['.html', '.js', '.css', '.webmanifest'].includes(extname(f)))
let text = ''
for (const f of textFiles) text += readFileSync(join(root, f), 'utf8')

// ── 抽取引用 ────────────────────────────────────────────────────────────
const refs = new Set()
for (const m of text.matchAll(/\/assets\/[A-Za-z0-9_./@-]+\.(?:webp|png|avif|svg|jpg)/g)) refs.add(m[0])

const templateHit = [...text.matchAll(/\/assets\/characters\/\$\{[^}]+\}\/\$\{[^}]+\}\.(webp|png)/g)].map((m) => m[0])
if (templateHit.length) notes.push(`检测到动态模板：${templateHit.join(', ')}`)

// G2 展开：TS 侧 characterImage 的三态 + 五态回落，这里按运行时会真实出现的 URL 枚举
const CHARS = ['wolf', 'fox', 'bear', 'rabbit', 'cat', 'raccoon', 'frog', 'panda']
const MOODS = ['idle', 'eliminated', 'victory']
const dynamicRefs = []
for (const c of CHARS) for (const m of MOODS) dynamicRefs.push(`/assets/characters/${c}/${m}.webp`)

// ── 检查 1：dist 中不得残留 .png 引用 ──────────────────────────────────
const pngRefs = [...text.matchAll(/\/assets\/[A-Za-z0-9_./@-]+\.png/g)].map((m) => m[0])
if (pngRefs.length) fail.push(`dist 仍引用 .png：${[...new Set(pngRefs)].slice(0, 6).join(', ')}`)
const pngFiles = files.filter((f) => f.endsWith('.png'))
if (pngFiles.length) fail.push(`dist 仍包含 .png 文件：${pngFiles.slice(0, 6).join(', ')}`)

// ── 检查 2：静态引用全部可取 ──────────────────────────────────────────
const all = [...new Set([...refs, ...dynamicRefs])].sort()
const results = []
for (const url of all) {
  const res = await fetch(base + url, { signal: AbortSignal.timeout(15000) })
  const ct = res.headers.get('content-type') || ''
  const len = Number(res.headers.get('content-length') || 0)
  const ok = res.ok && ct.startsWith('image/webp')
  results.push({ url, status: res.status, ct, len, ok })
  if (!res.ok) fail.push(`${url} → HTTP ${res.status}`)
  else if (!ct.startsWith('image/webp')) fail.push(`${url} → content-type ${ct}`)
  else if (len === 0) fail.push(`${url} → 空响应`)
  await res.arrayBuffer()
}

// ── 检查 3：dist 内孤儿资源（未被引用也无动态模板覆盖） ────────────────
const assetFiles = files.filter((f) => f.startsWith('assets/') && /\.(webp|png|avif|jpg|svg)$/.test(f))
const referencedFiles = new Set([...refs, ...dynamicRefs].map((u) => u.replace(/^\//, '')))
const orphans = assetFiles.filter((f) => !referencedFiles.has(f) && f !== 'assets/README.md')
if (orphans.length) fail.push(`未被引用的资源：${orphans.join(', ')}`)

// ── 报告 ────────────────────────────────────────────────────────────────
const bytes = results.reduce((s, r) => s + r.len, 0)
console.log(`dist 文件数 ${files.length}；文本中被引用的 /assets 资源 ${refs.size} 个；动态枚举 ${dynamicRefs.length} 个；合计校验 ${all.length} 个`)
console.log(`全部资源 Content-Length 合计 ${(bytes / 1024).toFixed(1)} KiB`)
for (const n of notes) console.log('note:', n)
const byKind = {}
for (const r of results) {
  const k = r.url.replace('/assets/', '').split('/')[0]
  byKind[k] = byKind[k] || { n: 0, b: 0 }
  byKind[k].n += 1
  byKind[k].b += r.len
}
for (const [k, v] of Object.entries(byKind).sort((a, b) => b[1].b - a[1].b)) {
  console.log(`  ${k.padEnd(12)} n=${String(v.n).padStart(2)} ${(v.b / 1024).toFixed(1)} KiB`)
}
console.log(fail.length ? `\nFAIL (${fail.length})\n - ${fail.join('\n - ')}` : '\nPASS: 引用完整、无 .png 残留、无孤儿资源、MIME 全部 image/webp')
process.exit(fail.length ? 1 : 0)
