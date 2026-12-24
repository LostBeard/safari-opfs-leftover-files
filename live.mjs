// Does a deployed page of SpawnDev.ILGPU.ML leave copies behind? Runs named tests of its /tests page in the real Safari on this Mac, and looks at the disk after each: node live.mjs <page> <Type.Test> [...]
// At the end this repository's own page writes 50 MB with createWritable(): one leftover then shows that this script would have seen others.
import { spawn, execSync } from 'node:child_process'
import http from 'node:http'
const [page, ...tests] = process.argv.slice(2), port = 4455, sleep = s => new Promise(r => setTimeout(r, s * 1000))
const sh = c => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 }).trim() } catch (e) { return (e.stdout ?? '').trim() } }
const sizes = () => sh(`sudo find /private/var/folders "${process.env.HOME}/Library/Containers" "${process.env.HOME}/Library/WebKit" -type f -name "FileSystemWritableStream*" -exec stat -f "%z" {} + 2>/dev/null`).split('\n').filter(Boolean).map(Number)
const look = what => { const s = sizes(); console.log(`| ${what} | ${s.length} | ${(s.reduce((a, b) => a + b, 0) / 1e6).toFixed(1)} MB |`); return s.length }
const driver = spawn('safaridriver', ['-p', String(port)], { stdio: ['ignore', 'inherit', 'inherit'] })
const call = (method, path, body) => new Promise((done, fail) => { const q = http.request({ host: 'localhost', port, path, method, headers: { 'content-type': 'application/json' } }, r => { let t = ''; r.on('data', d => t += d).on('end', () => { const v = JSON.parse(t || '{}').value; v?.error ? fail(new Error(`${v.error}: ${v.message}`)) : done(v) }) }); q.on('error', fail); q.end(body && JSON.stringify(body)) })
for (let i = 0; ; i++) { try { await call('GET', '/status'); break } catch (e) { if (i === 60) { console.log('safaridriver does not answer'); process.exit(1) } await sleep(1) } }
const press = `const [type, method] = arguments[0].split('.'); const r = [...document.querySelectorAll('table.unit-test-view tbody tr')].find(r => r.className.includes(type) && r.className.split(/[\\s.\\-]+/).includes(method)); if (!r) return 'none'; window.__row = r; const b = [...r.querySelectorAll('button')].find(b => b.textContent.trim() === 'Run'); if (!b) return 'no button'; b.click(); return 'ok';`
const state = `const r = window.__row, b = [...r.querySelectorAll('button')].find(b => b.textContent.trim() === 'Run'); return JSON.stringify({ busy: !b || b.disabled, cls: r.className, text: (r.querySelector('.test-state')?.textContent || '').replace(/\\s+/g, ' ').slice(0, 300) });`
let bad = 0
try {
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }), at = `/session/${s.sessionId}`, js = (script, args = []) => call('POST', at + '/execute/sync', { script, args })
  await call('POST', at + '/timeouts', { script: 120000, pageLoad: 180000 }); await call('POST', at + '/url', { url: new URL('tests', page).href })
  for (let i = 0; !(await js(`return !!document.querySelector('table.unit-test-ready')`)); i++) { if (i > 60) throw new Error('the test page did not come up'); await sleep(2) }
  console.log(`Safari ${s.capabilities.browserVersion}, ${sh('sw_vers -productVersion')}, ${page}, gpu: ${await js('return !!navigator.gpu')}\n\n| After | Leftover files | Their size |\n|---|---|---|`); look('nothing yet')
  for (const t of tests) {
    const how = await js(press, [t]); if (how !== 'ok') { bad++; console.log(`| ${t}: ${how} | | |`); continue } let r; do { await sleep(1); r = JSON.parse(await js(state)) } while (r.busy)
    const good = /test-success/.test(r.cls), none = /test-unsupported/.test(r.cls); if (!good) bad++; await sleep(2);      // a skipped test shows nothing
    if (look(`${t}: ${good ? 'passed' : none ? 'skipped, ' + r.text : 'FAILED, ' + r.text}`)) bad++
  }
  await call('POST', at + '/url', { url: 'https://lostbeard.github.io/safari-opfs-leftover-files/' }); await sleep(3)
  await call('POST', at + '/execute/async', { script: `const done = arguments[arguments.length - 1]; writeWithCreateWritable(50).then(done, e => done(String(e)))`, args: [] }); await sleep(2); if (look('control: createWritable(), 50 MB') !== 1) bad++
  await call('DELETE', at).catch(() => {})
} catch (e) { bad++; console.log('\nFAILED ' + (e.message || e.code || e)) }
driver.kill(); console.log(bad ? `\n${bad} NOT AS WANTED` : '\nALL AS WANTED'); process.exit(bad ? 1 : 0)
