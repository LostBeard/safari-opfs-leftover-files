// Speed and memory of both ways to write a file of 128 MiB, in one browser on this Mac: BROWSER=safari|chrome|firefox node speed.mjs [address] [runs]
// The bytes are made before the clock starts, and their SHA-256 is compared with the file's. Memory: the browser's processes together, every 50 ms, above what they had just before.
import { spawn, execSync } from 'node:child_process'
const page = process.argv[2] ?? 'http://localhost:8080/', runs = +(process.argv[3] ?? 5), which = process.env.BROWSER ?? 'safari', port = 4457, MiB = 1 << 20, N = 128
const kind = { safari: { driver: 'safaridriver', args: ['-p', port], caps: { browserName: 'safari' }, names: /WebKit|Safari/ }, chrome: { driver: 'chromedriver', args: [`--port=${port}`], caps: { browserName: 'chrome', 'goog:chromeOptions': { args: ['--headless=new'] } }, names: /Google Chrome/ },
  firefox: { driver: 'geckodriver', args: ['--port', port], caps: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'] } }, names: /firefox|plugin-container/i } }[which]
const sleep = ms => new Promise(r => setTimeout(r, ms)), driver = spawn(process.env[which === 'chrome' ? 'CHROMEWEBDRIVER' : 'GECKOWEBDRIVER'] && which !== 'safari' ? `${process.env[which === 'chrome' ? 'CHROMEWEBDRIVER' : 'GECKOWEBDRIVER']}/${kind.driver}` : kind.driver, kind.args.map(String), { stdio: 'ignore' }); await sleep(2500)
const call = async (method, at, body) => { const r = await fetch(`http://localhost:${port}${at}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), j = await r.json(); if (j.value?.error) throw new Error(`${j.value.error}: ${j.value.message}`); return j.value }
const memory = () => execSync('ps -axo rss=,comm=', { encoding: 'utf8', maxBuffer: 1 << 24 }).split('\n').filter(l => kind.names.test(l)).reduce((a, l) => a + parseInt(l), 0) / 1024
const setup = `const done = arguments[arguments.length - 1]; (async () => { const N = ${N}, MiB = ${MiB}, whole = new Uint8Array(N * MiB); for (let at = 0; at < whole.length; at += 65536) crypto.getRandomValues(whole.subarray(at, at + 65536)); const hex = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
  self.pieces = Array.from({ length: N }, (_, i) => whole.slice(i * MiB, (i + 1) * MiB)); self.right = await hex(whole); self.hex = hex;
  const src = 'let f, d, n; onmessage = async ({ data: [op, a, b] }) => { try { if (op === "open") { d = await navigator.storage.getDirectory(); n = a; f = await (await d.getFileHandle(n + ".writing", { create: true })).createSyncAccessHandle(); f.truncate(0) } else if (op === "write") f.write(b, { at: a }); else { f.flush(); f.close(); } postMessage("") } catch (e) { postMessage(String(e)) } }';
  self.w = new Worker(URL.createObjectURL(new Blob([src]))); self.ask = (m, t) => new Promise((ok, no) => { w.onmessage = e => e.data ? no(new Error(e.data)) : ok(); w.postMessage(m, t ?? []) }); return self.right })().then(done, e => done('ERROR ' + e))`
const write = way => `const done = arguments[arguments.length - 1]; (async () => { const root = await navigator.storage.getDirectory(), t0 = performance.now(); let t1;
  if (${way === 'worker'}) { await ask(['open', 'speed']); for (let i = 0; i < pieces.length; i++) { const c = pieces[i].slice(); await ask(['write', i * ${MiB}, c], [c.buffer]) } t1 = performance.now(); await ask(['close']); const h = await root.getFileHandle('speed.writing'); await h.move(root, 'speed') }
  else { const s = await (await root.getFileHandle('speed', { create: true })).createWritable(); for (const p of pieces) await s.write(p); t1 = performance.now(); await s.close() }
  const t2 = performance.now(); return { write: Math.round(t1 - t0), close: Math.round(t2 - t1) } })().then(v => done(JSON.stringify(v)), e => done('ERROR ' + e))`
const check = `const done = arguments[arguments.length - 1]; (async () => { const root = await navigator.storage.getDirectory(), f = await (await root.getFileHandle('speed')).getFile(), same = await hex(await f.arrayBuffer()) === right; await root.removeEntry('speed'); return same ? 'same' : 'OTHER BYTES' })().then(done, e => done('ERROR ' + e))`
let failed = 0; const all = { worker: [], createWritable: [] }
try {
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: kind.caps } }), session = `/session/${s.sessionId}`, run = script => call('POST', session + '/execute/async', { script, args: [] })
  await call('POST', session + '/timeouts', { script: 120000 }); await call('POST', session + '/url', { url: page }); await sleep(1500); const r = await run(setup); if (!/^[0-9a-f]{64}$/.test(r)) throw new Error(r)
  for (let i = 0; i < runs; i++) for (const way of i % 2 ? ['createWritable', 'worker'] : ['worker', 'createWritable']) {
    await sleep(700); const before = memory(); let peak = before, on = true; const watch = (async () => { while (on) { peak = Math.max(peak, memory()); await sleep(50) } })(); const v = await run(write(way)); on = false; await watch; const c = await run(check)
    if (v.startsWith('ERROR') || c !== 'same') { failed++; console.log(`FAILED ${way}: ${v} ${c}`); continue } all[way].push({ ...JSON.parse(v), peak: Math.round(peak - before) })
  }
  const span = (a, k) => { const v = a.map(k).sort((x, y) => x - y); return `${v[v.length >> 1]} (${v[0]} to ${v.at(-1)})` }
  console.log(`${which} ${s.capabilities.browserVersion}, ${N} MiB in pieces of 1 MiB, ${runs} runs each, in turn; median (least to most)\n\n| | Writing, ms | Closing, ms | Together, ms | Memory above before, MB | SHA-256 |\n|---|---|---|---|---|---|`)
  for (const [way, a] of Object.entries(all)) if (a.length) console.log(`| ${way === 'worker' ? 'sync access handle in a worker, renamed at the end' : 'createWritable'} | ${span(a, x => x.write)} | ${span(a, x => x.close)} | ${span(a, x => x.write + x.close)} | ${span(a, x => x.peak)} | same, ${a.length} of ${runs} |`)
  await call('DELETE', session).catch(() => {})
} catch (e) { failed++; console.log('FAILED ' + e.message) }
driver.kill(); process.exit(failed ? 1 : 0)
