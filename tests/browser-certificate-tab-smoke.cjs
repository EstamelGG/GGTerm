const { app } = require('electron')
const { spawnSync } = require('node:child_process')
const https = require('node:https')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aterm-cert-tab-'))
app.setPath('userData', root)
fs.writeFileSync(
  path.join(root, 'preferences.json'),
  JSON.stringify({ locale: 'en', perfMonitorDisabled: true })
)
const key = path.join(root, 'key.pem'),
  cert = path.join(root, 'cert.pem')
const generated = spawnSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    key,
    '-out',
    cert,
    '-days',
    '1',
    '-subj',
    '/CN=localhost'
  ],
  { encoding: 'utf8' }
)
if (generated.status !== 0) throw new Error(generated.stderr)
const server = https.createServer(
  { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
  (_request, response) => response.end('<title>Approved fixture</title>Ready')
)
const listening = new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const deadline = setTimeout(() => app.exit(1), 30000)
app.on('browser-window-created', (_event, win) => {
  win.showInactive = () => {}
  win.webContents.setBackgroundThrottling(false)
  const js = (script) => win.webContents.executeJavaScript(script)
  const waitFor = async (script) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await js(script)) return
      await delay(50)
    }
    throw new Error(`Timeout: ${script}`)
  }
  void (async () => {
    await listening
    await waitFor(`!!window.aterm && !!document.querySelector('button[aria-label="Browser"]')`)
    await js(`document.querySelector('button[aria-label="Browser"]').click()`)
    await waitFor(`!!document.querySelector('input[aria-label="Enter a URL"]')`)
    const target = `https://127.0.0.1:${server.address().port}`
    const blocked = await js(`window.aterm.browser.open(${JSON.stringify(target)})`)
    assert.ok(blocked.certificateError)
    await waitFor(`!!document.querySelector('[data-attention="true"]')`)
    await js(`window.aterm.browser.open('about:blank')`)
    await waitFor(
      `document.querySelector('[data-attention] button').getAttribute('aria-pressed') === 'false'`
    )
    assert.equal(await js(`document.querySelectorAll('[data-attention]').length`), 1)
    const animation = await js(
      `{ const s = getComputedStyle(document.querySelector('[data-attention]')); ({ name: s.animationName, duration: s.animationDuration, iterations: s.animationIterationCount }) }`
    )
    assert.equal(animation.name, 'tab-attention-blink')
    assert.equal(animation.duration, '1.6s')
    assert.equal(animation.iterations, 'infinite')
    await delay(250)
    fs.writeFileSync(
      '/tmp/aterm-certificate-tab.png',
      (await win.webContents.capturePage()).toPNG()
    )
    await js(`document.querySelector('button[aria-label="Hosts"]').click()`)
    await delay(250)
    fs.writeFileSync(
      '/tmp/aterm-browser-active-header.png',
      (await win.webContents.capturePage()).toPNG()
    )
    await js(`document.querySelector('button[aria-label="Browser"]').click()`)
    win.webContents.debugger.attach('1.3')
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
    })
    assert.equal(
      await js(`getComputedStyle(document.querySelector('[data-attention]')).animationName`),
      'none'
    )
    assert.notEqual(
      await js(`getComputedStyle(document.querySelector('[data-attention]')).borderColor`),
      'rgba(0, 0, 0, 0)'
    )
    win.webContents.debugger.detach()
    await js(`document.querySelector('[data-attention] button').click()`)
    await waitFor(`document.body.innerText.includes('Cannot verify this website')`)
    await js(
      `[...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Temporarily trust certificate and continue').click()`
    )
    await waitFor(`!document.querySelector('[data-attention]')`)
    await waitFor(
      `window.aterm.browser.list().then(state => state.tabs.some(tab => tab.id === ${JSON.stringify(blocked.id)} && tab.title === 'Approved fixture' && !tab.loading))`
    )
    const state = await js('window.aterm.browser.list()')
    assert.ok(state.tabs.find((tab) => tab.id === blocked.id).certificateTrust)
    assert.equal(await js(`document.querySelectorAll('.tab-chip-attention').length`), 0)
    console.log(
      'PASS: real TLS failure highlights only the blocked background tab; warning animation and reduced-motion fallback; manual approval clears attention'
    )
    clearTimeout(deadline)
    server.closeAllConnections()
    server.close()
    app.exit(0)
  })().catch((error) => {
    console.error(error)
    clearTimeout(deadline)
    app.exit(1)
  })
})
require('../out/main/index.js')
