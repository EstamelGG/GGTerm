const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aterm-bookmark-folders-'))
app.setPath('userData', root)
fs.writeFileSync(
  path.join(root, 'preferences.json'),
  JSON.stringify({ locale: 'en', perfMonitorDisabled: true })
)
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const deadline = setTimeout(() => app.exit(1), 45000)
app.on('browser-window-created', (_event, win) => {
  win.showInactive = () => {}
  win.webContents.setBackgroundThrottling(false)
  const errors = []
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') errors.push(event.message)
  })
  const js = (script) => win.webContents.executeJavaScript(script)
  const waitFor = async (script) => {
    for (let i = 0; i < 160; i++) {
      if (await js(script)) return
      await delay(50)
    }
    throw new Error(`Timeout: ${script}\n${await js('document.body.innerText')}`)
  }
  const click = (label) =>
    js(
      `[...document.querySelectorAll('button')].find(e => e.getClientRects().length && (e.getAttribute('aria-label') === ${JSON.stringify(label)} || e.textContent.trim() === ${JSON.stringify(label)})).click()`
    )
  const field = (label, value) =>
    js(`{
    const input = [...document.querySelectorAll('[data-slot="popover-content"] input')].find(e => e.getAttribute('aria-label') === ${JSON.stringify(label)} || document.getElementById(e.getAttribute('aria-labelledby'))?.textContent.trim() === ${JSON.stringify(label)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }`)
  const enter = (name) =>
    js(
      `[...document.querySelectorAll('button[title]')].find(e => e.title === ${JSON.stringify(name)}).click()`
    )
  const folderAction = (name, label) =>
    js(`{
    const row = [...document.querySelectorAll('button[title]')].find(e => e.title === ${JSON.stringify(name)}).parentElement;
    row.querySelector('button[aria-label="${label}"]').click();
  }`)
  const capture = async (name) => {
    await delay(250)
    fs.writeFileSync(
      `/tmp/aterm-bookmarks-${name}.png`,
      (await win.webContents.capturePage()).toPNG()
    )
  }
  void (async () => {
    await waitFor(`!!document.querySelector('button[aria-label="Browser"]')`)
    await click('Browser')
    await waitFor(`!!document.querySelector('button[aria-label="Bookmarks"]')`)
    await click('Bookmarks')
    await waitFor(`!!document.querySelector('button[aria-label="New folder"]:not(:disabled)')`)
    await click('New folder')
    await field('Folder name', 'Work')
    await click('Save')
    await waitFor(`!!document.querySelector('button[title="Bookmarks root / Work"]')`)
    await enter('Bookmarks root / Work')
    await click('New folder')
    await field('Folder name', 'Docs')
    await click('Save')
    await waitFor(`!!document.querySelector('button[title="Bookmarks root / Work / Docs"]')`)
    await enter('Bookmarks root / Work / Docs')
    await click('Add bookmark')
    await field('Name', 'Guide')
    await field('Enter a URL', 'https://example.test/guide')
    await click('Save')
    await waitFor(`document.body.innerText.includes('Guide')`)
    const saved = await js('window.aterm.browser.bookmarks.tree()')
    const docs = saved.folders.find((folder) => folder.name === 'Docs')
    assert.equal(saved.bookmarks[0].folderId, docs.id)
    await capture('nested')
    const other = await js(`window.aterm.browser.bookmarks.createFolder({name:'References'})`)
    await js(
      `window.aterm.browser.bookmarks.update(${JSON.stringify(saved.bookmarks[0].id)}, {folderId:${JSON.stringify(other.id)}})`
    )
    await waitFor(`document.body.innerText.includes('No bookmarks or subfolders here yet')`)
    await click('Go to parent folder')
    await folderAction('Bookmarks root / Work / Docs', 'Edit folder')
    await field('Folder name', 'Manuals')
    await js(
      `document.querySelector('[role="combobox"][aria-label="Parent folder"]').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}))`
    )
    await waitFor(`!!document.querySelector('[role="option"]')`)
    await js(
      `[...document.querySelectorAll('[role="option"]')].find(e => e.textContent.trim() === 'References').click()`
    )
    await click('Save')
    await waitFor(`document.body.innerText.includes('No bookmarks or subfolders here yet')`)
    await click('Bookmarks root')
    await folderAction('Bookmarks root / Work', 'Delete empty folder')
    await waitFor(`!document.querySelector('button[title="Bookmarks root / Work"]')`)
    await field('Search names or URLs in all folders', 'Guide')
    await waitFor(`document.body.innerText.includes('Bookmarks root / References')`)
    await capture('search')
    await field('Search names or URLs in all folders', '')
    await enter('Bookmarks root / References')
    assert.equal(
      await js(`document.querySelector('button[aria-label="Delete empty folder"]') !== null`),
      true
    )
    await js(
      `window.aterm.browser.bookmarks.updateFolder(${JSON.stringify(other.id)}, {name:'参考资料'})`
    )
    await waitFor(`document.body.innerText.includes('参考资料')`)
    await js(`window.aterm.locale.apply('zh-CN')`)
    await capture('folders')
    win.setMinimumSize(360, 500)
    win.setSize(390, 700)
    await delay(250)
    const fits = await js(
      `{ const popup = document.querySelector('[data-slot="popover-content"]'); const box = popup.getBoundingClientRect(); box.width <= innerWidth && box.left >= 0 && box.right <= innerWidth && popup.scrollWidth <= popup.clientWidth }`
    )
    assert.ok(fits, 'folder popup must fit a narrow window')
    await capture('narrow')
    const persisted = JSON.parse(fs.readFileSync(path.join(root, 'browser-bookmarks.json'), 'utf8'))
    assert.equal(persisted.bookmarks[0].folderId, other.id)
    assert.equal(persisted.folders.find((folder) => folder.id === docs.id).parentId, other.id)
    assert.deepEqual(errors, [])
    console.log(
      'PASS: nested folder creation, destination selection, shared live moves, rename/reparent, empty-folder deletion, global search, persisted tree, narrow popup, no renderer errors'
    )
    clearTimeout(deadline)
    app.exit(0)
  })().catch((error) => {
    console.error(error)
    clearTimeout(deadline)
    app.exit(1)
  })
})
require('../out/main/index.js')
