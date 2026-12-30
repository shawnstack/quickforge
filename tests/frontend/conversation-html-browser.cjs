const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')

async function run() {
  const dir = fs.mkdtempSync(path.resolve('.qf-export-browser-'))
  try {
    const { build } = await import('vite')
    const { sessionExportPage } = await import('../../server/routes/session-export.mjs')
    const messages = Array.from({ length: 5103 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', timestamp: Date.now(), content: `Row-${i}-end` }))
    const rich = '<card title="Dashboard"><stat label="Count" value="31"/><trend values="3,2,5"/><bars><part label="Test" value="14"/><part label="Other" value="26"/></bars><details title="More">HIDDEN_DETAIL</details><button submit>Go</button></card>\n\n$\\frac{1}{2}$\n\n|x|y|\n|---|---|\n|1|2|\n\n```ts\nconst a = 42\n```\n\n![bad](https://evil.invalid/path) <script>window.bad=1</script>'
    messages[1].content = [{ type: 'text', text: rich }, { type: 'thinking', thinking: 'DO_NOT_LEAK' }, { type: 'toolCall', name: 'run_command', arguments: { secret: 'DO_NOT_LEAK' } }]
    messages[0].content += '长正文'.repeat(24000) + 'USER_TAIL'
    messages.at(-1).role = 'assistant'
    messages.at(-1).content += 'Long body '.repeat(7200) + 'ASSISTANT_TAIL'
    messages[0].role = 'user-with-attachments'
    messages[0].attachments = [{ type: 'image', mimeType: 'image/png', content: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }]
    const session = { agent: { state: { messages, systemPrompt: 'DO_NOT_LEAK' } }, title: 'Offline test' }
    const pages = {}
    for (let i = 0; i < messages.length;) {
      const page = sessionExportPage('workspace', i, { session })
      pages[`/api/sessions/workspace/export?from=${i}`] = page
      i += page.messages.length
    }
    await build({
      configFile: false, envFile: false, publicDir: false, logLevel: 'warn',
      resolve: { alias: { '@': path.resolve('src') } }, define: { 'process.env.NODE_ENV': '"production"' },
      build: { outDir: dir, emptyOutDir: false, lib: { entry: path.resolve('src/components/chat/export/download.ts'), formats: ['iife'], name: 'ExportTest', fileName: () => 'test.js' } },
    })
    fs.writeFileSync(path.join(dir, 'test.html'), '<!doctype html><html class="dark"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';script-src \'self\';img-src data:;style-src \'unsafe-inline\'"><body><script src="test.js"></script><script src="fixture.js"></script></body></html>')
    fs.writeFileSync(path.join(dir, 'fixture.js'), `const pages=${JSON.stringify(pages)}; window.fetch=async url=>Response.json(pages[url]);`)
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawnSync(require('electron'), [`--user-data-dir=${dir}/profile`, __filename, dir], { env, stdio: 'inherit', timeout: 120000 })
    assert.equal(child.status, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
  }
}

async function inspect() {
  const { app, BrowserWindow } = require('electron')
  const dir = process.argv.at(-1)
  const output = path.join(dir, 'offline.html')
  app.disableHardwareAcceleration()
  await app.whenReady()
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false, partition: 'isolated-export' } })
  const web = win.webContents
  web.on('console-message', details => console.log(details.message?.slice(0, 500)))
  const requests = []
  web.session.enableNetworkEmulation({ offline: true })
  web.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (event, done) => { requests.push(event.url); done({ cancel: true }) })
  await win.loadFile(path.join(dir, 'test.html'))
  async function save(filename, expression, expectedCount) {
    const saved = new Promise(resolve => web.session.once('will-download', (_event, item) => {
      item.setSavePath(filename)
      item.once('done', (_, state) => resolve(state))
    }))
    const result = await web.executeJavaScript(expression)
    assert.equal(await saved, 'completed')
    assert.equal(result.visible, expectedCount)
  }
  await save(output, `ExportTest.downloadTranscript('workspace')`, 5103)
  const answer = path.join(dir, 'answer.html')
  await save(answer, `ExportTest.downloadFinalAnswer([pages['/api/sessions/workspace/export?from=0'].messages[1].parts[0].text, 'ANSWER_TAIL token=DO_NOT_LEAK'], 1770000000000, { role: 'user', timestamp: 1769999990000, content: 'TURN_QUESTION token=DO_NOT_LEAK' }, 'Offline test')`, 2)
  assert.doesNotMatch(fs.readFileSync(answer, 'utf8'), /DO_NOT_LEAK|evil\.invalid|<script|Row-0-end|ASSISTANT_TAIL/i)
  const html = fs.readFileSync(output, 'utf8')
  assert.doesNotMatch(html, /DO_NOT_LEAK|evil\.invalid|<script|<link|src="(?!data:)/i)
  web.debugger.attach('1.3')
  await web.debugger.sendCommand('Network.enable')
  await web.debugger.sendCommand('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await win.loadFile(output)
  const facts = await web.executeJavaScript(`(async()=>{
    const q = s => document.querySelector(s)
    const rows = document.querySelectorAll('article')
    const details = q('.hc details')
    details.querySelector('summary').click()
    for (const image of document.images) {
      image.scrollIntoView()
      await image.decode()
    }
    await document.fonts.ready
    return {
      offline: !navigator.onLine, rows: rows.length, first: rows[0].innerText.includes('Row-0-end'), mid: rows[2500].innerText.includes('Row-2500-end'), last: rows[5102].innerText.includes('Row-5102-end'),
      longUser: rows[0].innerText.includes('USER_TAIL'), longAssistant: rows[5102].innerText.includes('ASSISTANT_TAIL'),
      image: q('img').naturalWidth, fonts: [...document.fonts].filter(f => f.family.startsWith('KaTeX') && f.status==='loaded').length,
      chart: q('.hc-trend svg').getBoundingClientRect().height, bars: q('.hc-bars-fill').getBoundingClientRect().width, stat: q('.hc-stat').innerText.includes('31'),
      expanded: details.open && details.innerText.includes('HIDDEN_DETAIL'), code: !!q('.qf-hl-keyword'), table: !!q('table'), formula: !!q('.katex'), dark: getComputedStyle(document.body).backgroundColor,
      safe: !window.bad && !q('script,form,iframe,a[href],button:enabled,input:enabled') && !q('.tool').open
    }
  })()`)
  await win.loadFile(answer)
  const single = await web.executeJavaScript(`(async () => {
    await document.fonts.ready
    document.querySelector('.hc summary').click()
    return !navigator.onLine && document.querySelectorAll('article').length === 2
      && document.title === 'Offline test'
      && document.querySelector('main > header > h1')?.textContent === 'Offline test'
      && !document.querySelector('main > header small')
      && document.body.innerText.includes('TURN_QUESTION')
      && document.body.innerText.includes('ANSWER_TAIL') && document.body.innerText.includes('HIDDEN_DETAIL')
      && !!document.querySelector('.qf-user-message')
      && !!document.querySelector('.hc-trend svg') && !!document.querySelector('.katex')
      && !!document.querySelector('.qf-hl-keyword') && !!document.querySelector('table')
      && !document.querySelector('.tool,a[href],script,button:enabled')
  })()`)
  assert.equal(single, true)
  console.log({ ...facts, single, requests, bytes: html.length })
  assert.equal(requests.length, 0)
  assert.equal(facts.rows, 5103)
  assert.ok(Object.values(facts).every(Boolean))
  win.destroy()
}

if (process.versions.electron) {
  inspect().then(() => require('electron').app.exit(0)).catch(error => { console.error(error); require('electron').app.exit(1) })
} else {
  run().catch(error => { console.error(error); process.exitCode = 1 })
}
