import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  stores: new Map<string, Record<string, unknown>>(),
  tabs: [] as { id: string; title: string; url: string }[],
  open: vi.fn(),
  show: vi.fn()
}))
vi.mock('electron-store', () => ({
  default: class {
    name: string
    constructor(config: { name: string; defaults: Record<string, unknown> }) {
      this.name = config.name
      if (!state.stores.has(this.name))
        state.stores.set(this.name, structuredClone(config.defaults))
    }
    get(key: string): unknown {
      return structuredClone(state.stores.get(this.name)![key])
    }
    set(key: string | Record<string, unknown>, value?: unknown): void {
      if (typeof key === 'string') state.stores.get(this.name)![key] = structuredClone(value)
      else Object.assign(state.stores.get(this.name)!, structuredClone(key))
    }
  }
}))
vi.mock('../src/main/browser', () => ({
  browserState: () => ({ tabs: state.tabs }),
  openBrowser: state.open,
  showBrowser: state.show
}))
vi.mock('../src/main/ai/tools/shared', async () => {
  const { z } = await import('zod')
  return {
    defineTool: (name: string, definition: object) => ({ name, ...definition }),
    intentSchema: z.string().optional()
  }
})
beforeEach(() => {
  state.stores.clear()
  state.tabs = []
  state.open.mockReset()
  state.show.mockReset()
  vi.resetModules()
})
it('persists bookmarks, deduplicates normalized URLs, searches and edits with stable IDs', async () => {
  const api = await import('../src/main/data/browserBookmarks')
  const item = api.saveBrowserBookmark({ title: '下载任务', url: 'https://example.com' })
  expect(api.saveBrowserBookmark({ title: '下载进度', url: 'https://example.com/' }).id).toBe(
    item.id
  )
  expect(api.listBrowserBookmarks()).toHaveLength(1)
  expect(api.listBrowserBookmarks('下载')[0].title).toBe('下载进度')
  expect(api.listBrowserBookmarks('EXAMPLE.COM')).toHaveLength(1)
  api.updateBrowserBookmark(item.id, { url: 'https://example.com/download' })
  vi.resetModules()
  const restored = await import('../src/main/data/browserBookmarks')
  expect(restored.getBrowserBookmark(item.id).url).toBe('https://example.com/download')
  expect(restored.getBrowserBookmark(item.id).createdAt).toBe(item.createdAt)
  restored.deleteBrowserBookmark(item.id)
  expect(restored.listBrowserBookmarks()).toEqual([])
})
it('rejects invalid URLs, empty updates and duplicate edits without changing the store', async () => {
  const api = await import('../src/main/data/browserBookmarks')
  for (const url of ['about:blank', 'file:///tmp/file', 'javascript:alert(1)', 'bad-url'])
    expect(() => api.saveBrowserBookmark({ url })).toThrow()
  const first = api.saveBrowserBookmark({ url: 'https://example.com/a' })
  api.saveBrowserBookmark({ url: 'https://example.com/b' })
  expect(() => api.updateBrowserBookmark(first.id, {})).toThrow()
  expect(() => api.updateBrowserBookmark(first.id, { url: 'https://example.com/b' })).toThrow()
  expect(api.getBrowserBookmark(first.id).url).toBe('https://example.com/a')
})
it('publishes user and Agent edits to the same bookmark subscribers', async () => {
  const api = await import('../src/main/data/browserBookmarks')
  const changed = vi.fn()
  const off = api.onBrowserBookmarksChanged(changed)
  const bookmark = api.saveBrowserBookmark({ url: 'https://example.com' })
  const { browserBookmarkTools } = await import('../src/main/ai/tools/browserBookmarks')
  const tool = browserBookmarkTools[0]
  await tool.handler(
    { action: 'update', bookmarkId: bookmark.id, title: 'Agent edited' },
    { sessionId: 'test', signal: new AbortController().signal }
  )
  expect(changed).toHaveBeenLastCalledWith([expect.objectContaining({ title: 'Agent edited' })])
  off()
  api.deleteBrowserBookmark(bookmark.id)
  expect(changed).toHaveBeenCalledTimes(2)
})
it('lets Agent save a tab and reopen its bookmark in the background while reusing matching tabs', async () => {
  state.tabs = [{ id: 'tab', title: 'Dashboard', url: 'https://example.com/dashboard' }]
  const { browserBookmarkTools } = await import('../src/main/ai/tools/browserBookmarks')
  const tool = browserBookmarkTools[0]
  const invocation = { sessionId: 'test', signal: new AbortController().signal }
  const bookmark = (await tool.handler({ action: 'save', tabId: 'tab' }, invocation)) as {
    id: string
  }
  const opened = await tool.handler({ action: 'open', bookmarkId: bookmark.id }, invocation)
  expect(opened).toMatchObject({ tabId: 'tab' })
  expect(state.open).not.toHaveBeenCalled()
  expect(state.show).not.toHaveBeenCalled()
  await tool.handler({ action: 'open', bookmarkId: bookmark.id, foreground: true }, invocation)
  expect(state.show).toHaveBeenCalledWith('tab')
  state.tabs = []
  state.open.mockResolvedValue({ id: 'new', url: 'https://example.com/dashboard' })
  expect(await tool.handler({ action: 'open', bookmarkId: bookmark.id }, invocation)).toMatchObject(
    { tabId: 'new' }
  )
  expect(state.open).toHaveBeenCalledWith('https://example.com/dashboard', false)
})

it('reads legacy bookmarks at root and preserves folder placement when saving a duplicate URL', async () => {
  state.stores.set('browser-bookmarks', {
    bookmarks: [
      { id: 'legacy', title: 'Old', url: 'https://old.test/', createdAt: 1, updatedAt: 1 }
    ]
  })
  const api = await import('../src/main/data/browserBookmarks')
  expect(api.browserBookmarkTree()).toEqual({
    bookmarks: [expect.objectContaining({ id: 'legacy', folderId: null })],
    folders: []
  })
  const folder = api.createBrowserBookmarkFolder({ name: '工作' })
  api.updateBrowserBookmark('legacy', { folderId: folder.id })
  expect(api.listBrowserBookmarks('', null)).toEqual([])
  expect(api.listBrowserBookmarks('', folder.id)).toHaveLength(1)
  expect(api.saveBrowserBookmark({ url: 'https://old.test', title: 'Updated' }).folderId).toBe(
    folder.id
  )
  api.saveBrowserBookmark({ url: 'https://old.test', folderId: null })
  expect(api.getBrowserBookmark('legacy').folderId).toBeNull()
  expect(() => api.updateBrowserBookmark('legacy', { folderId: 'missing' })).toThrow('not found')
  vi.resetModules()
  expect((await import('../src/main/data/browserBookmarks')).browserBookmarkTree().folders).toEqual(
    [folder]
  )
})

it('validates folder moves without partial writes and never deletes nonempty directories', async () => {
  const api = await import('../src/main/data/browserBookmarks')
  const parent = api.createBrowserBookmarkFolder({ name: 'Work' })
  const child = api.createBrowserBookmarkFolder({ name: 'Child', parentId: parent.id })
  const bookmark = api.saveBrowserBookmark({ url: 'https://example.test', folderId: child.id })
  const before = api.browserBookmarkTree()
  expect(() => api.updateBrowserBookmarkFolder(parent.id, { parentId: child.id })).toThrow(
    'descendants'
  )
  expect(() => api.updateBrowserBookmarkFolder(child.id, { parentId: child.id })).toThrow(
    'descendants'
  )
  expect(() => api.createBrowserBookmarkFolder({ name: ' work ' })).toThrow('already exists')
  expect(() => api.updateBrowserBookmarkFolder(child.id, { parentId: 'missing' })).toThrow(
    'not found'
  )
  expect(() => api.deleteBrowserBookmarkFolder(parent.id)).toThrow('empty')
  expect(() => api.deleteBrowserBookmarkFolder(child.id)).toThrow('empty')
  expect(api.browserBookmarkTree()).toEqual(before)
  api.updateBrowserBookmarkFolder(child.id, { parentId: null, name: 'Moved' })
  expect(api.getBrowserBookmark(bookmark.id).folderId).toBe(child.id)
  api.deleteBrowserBookmarkFolder(parent.id)
  api.updateBrowserBookmark(bookmark.id, { folderId: null })
  api.deleteBrowserBookmarkFolder(child.id)
  expect(api.browserBookmarkTree().folders).toEqual([])
  expect(api.getBrowserBookmark(bookmark.id).folderId).toBeNull()
})

it('checks the entire moved subtree against the depth limit', async () => {
  const api = await import('../src/main/data/browserBookmarks')
  let parentId: string | null = null
  for (let i = 0; i < 8; i++)
    parentId = api.createBrowserBookmarkFolder({ name: `Depth ${i}`, parentId }).id
  expect(() => api.createBrowserBookmarkFolder({ name: 'Too deep', parentId })).toThrow('8 levels')
  const sibling = api.createBrowserBookmarkFolder({ name: 'Sibling' })
  const child = api.createBrowserBookmarkFolder({ name: 'Nested', parentId: sibling.id })
  const before = api.browserBookmarkTree()
  expect(() => api.updateBrowserBookmarkFolder(sibling.id, { parentId })).toThrow('8 levels')
  expect(api.browserBookmarkTree()).toEqual(before)
  expect(api.browserBookmarkTree().folders.find((folder) => folder.id === child.id)?.parentId).toBe(
    sibling.id
  )
})

it('lets Agent create, browse, move and delete folders using the same shared data', async () => {
  const api = await import('../src/main/data/browserBookmarks')
  const { browserBookmarkTools } = await import('../src/main/ai/tools/browserBookmarks')
  const tool = browserBookmarkTools[0]
  const invoke = (input: Record<string, unknown>): Promise<unknown> =>
    tool.handler(input, { sessionId: 'test', signal: new AbortController().signal })
  const folder = (await invoke({ action: 'folder_create', name: '工作' })) as { id: string }
  const sub = (await invoke({ action: 'folder_create', name: '文档', parentId: folder.id })) as {
    id: string
  }
  const bookmark = api.saveBrowserBookmark({
    title: '指南',
    url: 'https://docs.test/',
    folderId: sub.id
  })
  const tree = (await invoke({ action: 'list', folderId: sub.id })) as {
    bookmarks: unknown[]
    folders: unknown[]
  }
  expect(tree.bookmarks).toEqual([
    expect.objectContaining({ id: bookmark.id, folderPath: ['工作', '文档'] })
  ])
  expect(tree.folders).toContainEqual(
    expect.objectContaining({ id: sub.id, path: ['工作', '文档'] })
  )
  await expect(invoke({ action: 'folder_delete', folderId: sub.id })).rejects.toThrow('empty')
  await invoke({ action: 'update', bookmarkId: bookmark.id, folderId: folder.id })
  expect(api.getBrowserBookmark(bookmark.id).folderId).toBe(folder.id)
  await invoke({ action: 'folder_update', folderId: sub.id, name: '资料', parentId: null })
  await invoke({ action: 'folder_delete', folderId: sub.id })
  expect(api.browserBookmarkTree().folders).toHaveLength(1)
  await expect(invoke({ action: 'folder_create' })).rejects.toThrow('name')
  await expect(invoke({ action: 'folder_delete', folderId: null })).rejects.toThrow('folderId')
})
