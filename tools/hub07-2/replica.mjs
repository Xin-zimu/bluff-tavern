// HUB-07.2 本地复刻服务：静态托管 + /socket.io 反向代理。
// 目标：在不动生产的前提下，用与线上 origin 相同的语义提供 dist，
// 使真实 Chrome 的渲染/传输测量可复现、可 A/B 对比。
//
// 与线上 nginx 对齐的三点（实测自 tavern.xins.dev）：
//   1. 除 /sw.js 外，全部响应 Cache-Control: private, no-store（当前线上即如此）；
//   2. 文本类型（js/css/html/json/svg/manifest）在客户端支持时 gzip，阈值 1024 字节；
//   3. /socket.io/ 反向代理，保留 WebSocket 升级。
//
// usage: node tools/hub07-2/replica.mjs --root=apps/web/dist --port=3100 --backend=http://127.0.0.1:3101

import http from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { gzipSync } from 'node:zlib'

const argv = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=')
    return [k, v.join('=') || true]
  }),
)
const root = resolve(argv.root || 'apps/web/dist')
const port = Number(argv.port || 3100)
const backend = new URL(argv.backend || 'http://127.0.0.1:3101')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg'])
const gzipCache = new Map()

// 源站级字节计量：Service Worker 接管后的请求在页面侧 encodedDataLength 为 0，
// 因此"实际传输量"以本服务实际写出的字节为准（与线上 origin→CDN 的出网量同口径）。
const log = []
function record(entry) {
  log.push(entry)
}

function gzipOf(filePath) {
  if (!gzipCache.has(filePath)) gzipCache.set(filePath, gzipSync(readFileSync(filePath), { level: 6 }))
  return gzipCache.get(filePath)
}

function cacheControlFor(pathname) {
  if (pathname === '/sw.js') return 'no-cache'
  return 'private, no-store'
}

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost')
  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400).end('bad request')
    return
  }
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  let filePath = resolve(root, rel)
  if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
    res.writeHead(403).end('forbidden')
    return
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    // 与线上 nginx `try_files $uri $uri/ /index.html` 一致：任何不存在的路径都回落到 index.html。
    // 线上实测 /favicon.ico 返回 200 text/html，因此浏览器不会产生控制台 404。
    filePath = join(root, 'index.html')
  }
  const ext = extname(filePath).toLowerCase()
  const stat = statSync(filePath)
  const headers = {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Cache-Control': cacheControlFor(pathname),
    'X-Content-Type-Options': 'nosniff',
  }
  const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '')
  if (COMPRESSIBLE.has(ext) && acceptsGzip && stat.size >= 1024) {
    const body = gzipOf(filePath)
    headers['Content-Encoding'] = 'gzip'
    headers['Content-Length'] = String(body.length)
    headers.Vary = 'Accept-Encoding'
    record({ t: Date.now(), url: pathname, status: 200, bytes: body.length, type: TYPES[ext], gzip: true })
    res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body)
    return
  }
  headers['Content-Length'] = String(stat.size)
  record({ t: Date.now(), url: pathname, status: 200, bytes: stat.size, type: TYPES[ext], gzip: false })
  res.writeHead(200, headers)
  if (req.method === 'HEAD') return res.end()
  createReadStream(filePath).pipe(res)
}

const server = http.createServer((req, res) => {
  if ((req.url || '').startsWith('/_stats')) {
    if ((req.url || '').startsWith('/_stats/reset')) log.length = 0
    const body = JSON.stringify({ count: log.length, bytes: log.reduce((s, e) => s + e.bytes, 0), entries: log })
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': String(Buffer.byteLength(body)) }).end(body)
    return
  }
  if ((req.url || '').startsWith('/health')) {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'ok', replica: true }))
    return
  }
  if ((req.url || '').startsWith('/socket.io/')) {
    const upstream = http.request(
      {
        host: backend.hostname,
        port: backend.port,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, host: backend.host },
      },
      (up) => {
        res.writeHead(up.statusCode || 502, up.headers)
        up.pipe(res)
      },
    )
    upstream.on('error', () => res.writeHead(502).end('bad gateway'))
    req.pipe(upstream)
    return
  }
  serveStatic(req, res)
})

// WebSocket 升级直通给后端（Socket.IO 协商到 websocket 传输时走这条路径）
server.on('upgrade', (req, socket, head) => {
  const upstream = http.request({
    host: backend.hostname,
    port: backend.port,
    method: req.method,
    path: req.url,
    headers: { ...req.headers, host: backend.host },
  })
  upstream.end()
  upstream.on('upgrade', (upRes, upSocket, upHead) => {
    const lines = [`HTTP/1.1 101 ${upRes.statusMessage || 'Switching Protocols'}`]
    for (let i = 0; i < upRes.rawHeaders.length; i += 2) lines.push(`${upRes.rawHeaders[i]}: ${upRes.rawHeaders[i + 1]}`)
    socket.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (upHead?.length) socket.write(upHead)
    if (head?.length) upSocket.write(head)
    upSocket.pipe(socket).pipe(upSocket)
    upSocket.on('error', () => socket.destroy())
    socket.on('error', () => upSocket.destroy())
  })
  upstream.on('error', () => socket.destroy())
})

server.listen(port, '127.0.0.1', () => {
  console.log(`replica listening on http://127.0.0.1:${port} root=${root} backend=${backend.href}`)
})
