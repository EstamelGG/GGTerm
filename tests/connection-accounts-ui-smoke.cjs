/* Built Electron UI and real SSH authentication, with isolated credentials and host keys. */
const { app, session } = require('electron')
const { Server, utils } = require('ssh2')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aterm-accounts-ui-'))
app.setPath('userData', root)
fs.writeFileSync(
  path.join(root, 'preferences.json'),
  JSON.stringify({ locale: 'en', perfMonitorDisabled: true })
)
const deadline = setTimeout(() => {
  console.error('Account UI smoke timed out')
  app.exit(1)
}, 45000)
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const attempts = []
const peers = new Set()
const server = new Server(
  { hostKeys: [utils.generateKeyPairSync('ecdsa', { bits: 256 }).private] },
  (peer) => {
    peers.add(peer)
    peer.on('error', () => {})
    peer.on('close', () => peers.delete(peer))
    peer.on('authentication', (ctx) => {
      if (ctx.method === 'password') {
        attempts.push(ctx.username)
        if (ctx.password === 'smoke-good') {
          ctx.accept()
          return
        }
      }
      ctx.reject(['password'])
    })
  }
)
const listening = new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
app.whenReady().then(() => {
  session.defaultSession.protocol.handle('https', () => new Response('{}', { status: 404 }))
})
app.on('browser-window-created', (_event, win) => {
  win.showInactive = () => {}
  win.webContents.setBackgroundThrottling(false)
  const errors = []
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message)
  })
  const js = (script) => win.webContents.executeJavaScript(script)
  async function waitFor(script) {
    const until = Date.now() + 10000
    while (Date.now() < until) {
      if (await js(script)) return
      await delay(50)
    }
    throw new Error(`Timeout: ${script}; body: ${await js('document.body.innerText')}`)
  }
  const click = (label) =>
    js(
      `[...document.querySelectorAll('button')].find(e => e.getClientRects().length && e.textContent.trim() === ${JSON.stringify(label)}).click()`
    )
  const field = (label, value) =>
    js(`{
    const input = [...document.querySelectorAll('input')].find(e => document.getElementById(e.getAttribute('aria-labelledby'))?.textContent.replace('*', '').trim() === ${JSON.stringify(label)});
    if (!input) throw new Error('Missing field');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(String(value))});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }`)
  const editAccount = (name) =>
    js(`{
    const row = [...document.querySelectorAll('[data-account-id]')].find(e => e.querySelector('[title]')?.title === ${JSON.stringify(name)});
    [...row.querySelectorAll('button')].find(e => e.textContent.trim() === 'Edit').click();
  }`)
  const menu = async (name, action) => {
    await js(
      `document.querySelector('button[aria-label="Actions for ${name}"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`
    )
    await waitFor(`!!document.querySelector('[role="menuitem"]')`)
    await js(
      `[...document.querySelectorAll('[role="menuitem"]')].find(e => e.textContent.trim() === ${JSON.stringify(action)}).click()`
    )
  }
  const capture = async (name) => {
    await delay(250)
    fs.writeFileSync(`/tmp/aterm-${name}.png`, (await win.webContents.capturePage()).toPNG())
  }
  const height = () =>
    js(`document.querySelector('[role="dialog"]').getBoundingClientRect().height`)
  void (async () => {
    await listening
    await waitFor(`!!document.querySelector('button[aria-label="Hosts"]')`)
    await js(`document.querySelector('button[aria-label="Hosts"]').click()`)
    await waitFor(
      `[...document.querySelectorAll('button')].some(e => e.textContent.trim() === 'New Host')`
    )
    await click('New Host')
    await waitFor(`!!document.querySelector('[role="dialog"] input')`)
    await field('Name', 'Account smoke')
    await field('Address', '127.0.0.1')
    await field('Port', server.address().port)
    await capture('accounts-basic')
    const basicHeight = await height()
    await click('Configure account')
    await field('Alias (optional)', '管理员')
    await field('Login Password', 'smoke-good')
    await click('Apply changes')
    await click('Add account')
    await field('Username', 'rejected')
    await field('Login Password', 'smoke-wrong')
    await click('Add account')
    await click('Add account')
    await field('Username', 'deploy')
    await field('Login Password', 'smoke-good')
    await js(`document.querySelector('[role="dialog"] [role="switch"]').click()`)
    await click('Add account')
    await editAccount('管理员')
    assert.equal(await js(`document.querySelector('input[type="password"]').value`), 'smoke-good')
    await field('Login Password', 'discard-me')
    await click('Cancel editing')
    await editAccount('管理员')
    assert.equal(await js(`document.querySelector('input[type="password"]').value`), 'smoke-good')
    await click('Cancel editing')
    assert.equal(await height(), basicHeight, 'list must keep the dialog height stable')
    await capture('accounts-list')
    await click('Checks')
    await click('Check network')
    await waitFor(`document.querySelector('[role="dialog"]').innerText.includes('Port reachable')`)
    assert.deepEqual(attempts, [], 'network check must not authenticate')
    await click('Check all accounts')
    await waitFor(
      `document.querySelector('[role="dialog"]').innerText.includes('Authentication failed') && ![...document.querySelectorAll('button')].find(e => e.textContent === 'Check all accounts').disabled`
    )
    assert.equal(await height(), basicHeight, 'results must keep the dialog height stable')
    assert.deepEqual(attempts, ['root', 'rejected', 'deploy'])
    assert.equal(
      await js(
        `[...document.querySelectorAll('[role="dialog"] li')].filter(e => e.textContent.includes('Authenticated')).length`
      ),
      2
    )
    await delay(250)
    assert.equal(
      await js(`
      [...document.querySelectorAll('[role="dialog"] nav button span')].some(e => e.scrollWidth > e.clientWidth + 1)
    `),
      false,
      'sidebar labels must remain fully visible'
    )
    fs.writeFileSync('/tmp/aterm-account-checks.png', (await win.webContents.capturePage()).toPNG())
    await click('Create')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    const hosts = await js('window.aterm.connections.list()')
    assert.equal(hosts.length, 1)
    assert.equal(hosts[0].accounts.length, 3)
    assert.equal(hosts[0].username, 'deploy')
    assert.equal(hosts[0].accounts[0].alias, '管理员')
    const secrets = await js(`window.aterm.secrets.load(${JSON.stringify(hosts[0].id)})`)
    assert.equal(secrets.password, 'smoke-good')
    assert.equal(Object.keys(secrets.accounts).length, 3)
    assert.ok(!fs.readFileSync(path.join(root, 'connections.json'), 'utf8').includes('smoke-good'))
    await js(
      `document.querySelector('[data-column="actions"] button[aria-label="More actions"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`
    )
    await waitFor(`!!document.querySelector('[role="menuitem"]')`)
    await js(
      `[...document.querySelectorAll('[role="menuitem"]')].find(e => e.textContent.trim() === 'Edit').click()`
    )
    await waitFor(
      `!!document.querySelector('[role="dialog"]') && ![...document.querySelectorAll('[role="dialog"] button')].find(e => e.textContent.trim() === 'Save').disabled`
    )
    await click('Accounts')
    await editAccount('rejected')
    assert.equal(await js(`document.querySelector('input[type="password"]').value`), 'smoke-wrong')
    await click('Cancel editing')
    await menu('deploy', 'Delete this account')
    assert.ok(
      await js(
        `document.querySelector('[role="dialog"]').innerText.includes('“管理员” will become the default account.')`
      )
    )
    await click('Confirm account deletion')
    await menu('rejected', 'Delete this account')
    await click('Confirm account deletion')
    await click('Save')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    const revised = await js(`window.aterm.secrets.load(${JSON.stringify(hosts[0].id)})`)
    assert.equal(Object.keys(revised.accounts).length, 1)
    assert.ok(!JSON.stringify(revised).includes('smoke-wrong'))
    await js(`(async () => {
      const saved = (await window.aterm.connections.list())[0];
      const accounts = [saved.accounts[0], ...Array.from({ length: 49 }, (_, i) => ({ id: 'layout-' + i, username: 'service-account-' + i, authType: 'password' }))];
      await window.aterm.connections.update(saved.id, { accounts });
    })()`)
    await js(
      `document.querySelector('[data-column="actions"] button[aria-label="More actions"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`
    )
    await waitFor(`!!document.querySelector('[role="menuitem"]')`)
    await js(
      `[...document.querySelectorAll('[role="menuitem"]')].find(e => e.textContent.trim() === 'Edit').click()`
    )
    await click('Accounts')
    await waitFor(`document.querySelectorAll('[data-account-id]').length === 50`)
    await delay(250)
    assert.equal(await height(), basicHeight, '50 accounts must not grow the dialog')
    assert.ok(
      await js(
        `{ const list = document.querySelector('ul[aria-label="Account list"]'); list.scrollHeight > list.clientHeight }`
      )
    )
    await js(`window.aterm.locale.apply('zh-CN')`)
    await capture('accounts-many')
    await js(`window.aterm.locale.apply('en')`)
    await js(`{
      const input = document.querySelector('input[aria-label="Search alias or username"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'service-account-48');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }`)
    await waitFor(`document.querySelectorAll('[data-account-id]').length === 1`)
    await click('Cancel')
    await click('New Host')
    await field('Name', 'Layout test')
    await field('Address', '127.0.0.1')
    await click('Configure account')
    await click('Private Key')
    await js(`{
      const input = document.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'long-private-key-line'.repeat(200));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }`)
    assert.ok(
      await js(`{
      const toggle = document.querySelector('[role="dialog"] [role="switch"]');
      toggle.getBoundingClientRect().bottom <= document.querySelector('[data-slot="dialog-shell-footer"]').getBoundingClientRect().top;
    }`),
      'the default switch must fit in the desktop key editor'
    )
    await capture('account-editor')
    win.setMinimumSize(360, 500)
    win.setSize(390, 700)
    await delay(200)
    assert.equal(
      await js(
        `document.querySelector('[role="dialog"]').scrollWidth > document.querySelector('[role="dialog"]').clientWidth`
      ),
      false
    )
    fs.writeFileSync(
      '/tmp/aterm-accounts-narrow.png',
      (await win.webContents.capturePage()).toPNG()
    )
    await js(
      `document.querySelector('[role="dialog"] [role="switch"]').scrollIntoView({ block: 'nearest' })`
    )
    assert.ok(
      await js(`{
      const toggle = document.querySelector('[role="dialog"] [role="switch"]');
      toggle.getBoundingClientRect().bottom <= document.querySelector('[data-slot="dialog-shell-footer"]').getBoundingClientRect().top;
    }`),
      'all account controls must remain reachable in a narrow window'
    )
    await js(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
    )
    await waitFor(`!!document.querySelector('[data-account-id]')`)
    assert.equal(await js(`document.querySelectorAll('[data-account-id]').length`), 1)
    await js(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
    )
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    assert.deepEqual(errors, [])
    console.log(
      'PASS: add/switch/default/save/reopen/delete; network without auth; mixed batch results; narrow layout; Escape; no renderer errors'
    )
    console.log('Screenshots: /tmp/aterm-account-checks.png, /tmp/aterm-accounts-narrow.png')
    clearTimeout(deadline)
    for (const peer of peers) peer.end()
    server.close()
    app.exit(0)
  })().catch((error) => {
    console.error(error)
    clearTimeout(deadline)
    app.exit(1)
  })
})
require('../out/main/index.js')
