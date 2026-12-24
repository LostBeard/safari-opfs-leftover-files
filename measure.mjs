// Drives the real Safari with safaridriver on a Mac, and looks at the disk after each step: node measure.mjs [address] [MB]
// UPDATE=1: a file that is there already gets 1 MB in its middle, three times, instead of whole files
// IOS=1: Safari in an iPhone simulator, whose files lie on the Mac's disk
import { spawn, execSync } from 'node:child_process'
import http from 'node:http'
const page = process.argv[2] ?? 'https://lostbeard.github.io/safari-opfs-leftover-files/', MB = +(process.argv[3] ?? 200), port = 4455
const sh = c => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 }).trim() } catch (e) { return (e.stdout ?? '').trim() } }
const sleep = s => new Promise(r => setTimeout(r, s * 1000))
// where WebKit's network process keeps its temporary files, and Safari's website data
const ios = !!process.env.IOS, places = ios ? [process.env.HOME + '/Library/Developer/CoreSimulator/Devices'] : ['/private/var/folders', process.env.HOME + '/Library/Containers', process.env.HOME + '/Library/WebKit']
const leftovers = () => sh(`sudo find ${places.map(p => `"${p}"`).join(' ')} -type f -name "FileSystemWritableStream*" -exec stat -f "%z %N" {} + 2>/dev/null`).split('\n').filter(Boolean).map(l => ({ bytes: +l.split(' ')[0], path: l.slice(l.indexOf(' ') + 1) }))
const free = () => { sh('sync'); return +sh(`df -k /System/Volumes/Data | tail -1 | awk '{print $4}'`) * 1024 }
let before = 0
function look(what) {
  const l = leftovers(), f = free(); if (!before) before = f
  console.log(`| ${what} | ${l.length} | ${(l.reduce((a, x) => a + x.bytes, 0) / 1e6).toFixed(1)} MB | ${((before - f) / 1e6).toFixed(0)} MB |`)
  return l
}
console.log(`${sh('sw_vers -productName')} ${sh('sw_vers -productVersion')} (${sh('sw_vers -buildVersion')}), ${sh('safaridriver --version')}, ${MB} MB a write\n`)
const driver = spawn('safaridriver', ['-p', String(port)], { stdio: ['ignore', 'inherit', 'inherit'] }); driver.on('exit', c => console.log(`safaridriver ended with ${c}`))
// not fetch: it gives up after 5 minutes, and a simulator can take longer to answer for the first time
const call = (method, path, body) => new Promise((done, fail) => { const q = http.request({ host: 'localhost', port, path, method, headers: { 'content-type': 'application/json' } }, r => { let t = ''; r.on('data', d => t += d).on('end', () => { const v = JSON.parse(t || '{}').value; v?.error ? fail(new Error(`${v.error}: ${v.message}`)) : done(v) }) }); q.on('error', fail); q.end(body && JSON.stringify(body)) })
// a Mac that is busy with a simulator takes a while to start it
for (let i = 0; ; i++) { try { await call('GET', '/status'); break } catch (e) { if (i === 60) { console.log(`safaridriver does not answer: ${e.code ?? e.message}`); process.exit(1) } await sleep(1) } }
let session
const open = async () => { session = `/session/${(await call('POST', '/session', { capabilities: { alwaysMatch: ios ? { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': process.env.IOS } : { browserName: 'safari' } } })).sessionId}`; await call('POST', session + '/timeouts', { script: 300000 }); await call('POST', session + '/url', { url: page }); await sleep(2) }
const run = js => call('POST', session + '/execute/async', { script: `const done = arguments[arguments.length - 1]; (async () => { ${js} })().then(v => done(v ?? 'ok'), e => done(e.name + ': ' + e.message))`, args: [] })
let failed = 0
const step = async (what, js, want) => { const r = await run(js); if (want !== undefined && r !== want) { failed++; console.log(`| ${what}: FAILED, ${JSON.stringify(r)} | | | |`); return } await sleep(3); return look(what) }
try {
  await open(); console.log(await run('return navigator.userAgent') + '\n')
  console.log('| After | Leftover files | Their size | Free space lost |\n|---|---|---|---|'); look('nothing yet')
  await step('a sync access handle in a worker', `return writeInWorker(${MB})`, MB * 1e6)
  await step('that file removed', 'return remove()', 'ok')
  if (process.env.UPDATE) {
    await step(`a sync access handle in a worker again, the file stays`, `return writeInWorker(${MB})`, MB * 1e6); const times = []
    for (let i = 1; i <= 3; i++) { const t = await run(`return updateInPlace(${MB})`); times.push(t); if (!t.startsWith('open')) failed++; await sleep(3); look(`createWritable({ keepExistingData: true }), 1 MB written, closed, ${i}`) }
    await step('that file removed', 'return remove()', 'ok'); console.log('\n' + times.map((t, i) => `- update ${i + 1}: ${t}`).join('\n') + '\n')
  } else {
    await step('createWritable, closed', `return writeWithCreateWritable(${MB})`, MB * 1e6)
    await step('that file removed', 'return remove()', 'ok')
    await step('createWritable again, closed', `return writeWithCreateWritable(${MB})`, MB * 1e6)
    await step('that file removed', 'return remove()', 'ok')
    await step('createWritable, aborted', `return writeWithCreateWritable(${MB}, 'abort')`, 0)
    await step('that file removed', 'return remove()', 'ok')
  }
  await call('DELETE', session); sh(ios ? 'xcrun simctl terminate booted com.apple.mobilesafari' : 'killall Safari'); await sleep(8); look('Safari ended')
  await open(); await sleep(5); const last = look('Safari started again')
  console.log('\n' + (last.length ? 'Left behind:\n' + last.map(l => `- ${l.bytes} bytes: ${l.path.replace(/\/folders\/[^/]+\/[^/]+\//, '/folders/.../').replace(/^.*\/CoreSimulator\/Devices\/[^/]+\//, 'the simulator: ')}`).join('\n') : 'Nothing was left behind.'))
  await call('DELETE', session).catch(() => {})
} catch (e) { failed++; console.log('\nFAILED ' + (e.message || e.code || e)) }
driver.kill(); process.exit(failed ? 1 : 0)
