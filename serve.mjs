// Serves a folder cross-origin isolated (shared memory for WebAssembly threads), which GitHub Pages cannot: node serve.mjs <folder> <port>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'
const root = path.resolve(process.argv[2]), types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }
http.createServer((q, r) => {
  let file = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!file.startsWith(root)) { r.writeHead(403).end(); return }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { if (path.extname(file)) { r.writeHead(404).end(); return } file = path.join(root, 'index.html') }
  r.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store' }); fs.createReadStream(file).pipe(r)
}).listen(+process.argv[3], '127.0.0.1')
