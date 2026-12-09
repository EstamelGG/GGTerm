import Store from 'electron-store'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { z } from 'zod'
import type {
  BrowserBookmark,
  BrowserBookmarkInput,
  BrowserBookmarkTree,
  BrowserBookmarkFolder,
  BrowserBookmarkFolderInput
} from '../../shared/browserBookmarks'
import { bookmarkFolderPath } from '../../shared/browserBookmarks'

const store = new Store<BrowserBookmarkTree>({
  name: 'browser-bookmarks',
  defaults: { bookmarks: [], folders: [] }
})
const events = new EventEmitter()
const titleSchema = z.string().trim().min(1).max(200)
const urlSchema = z
  .string()
  .trim()
  .max(8000)
  .transform((value, ctx) => {
    try {
      const url = new URL(value)
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
    } catch {
      /* Invalid URL is reported below. */
    }
    ctx.addIssue({ code: 'custom', message: 'Bookmarks require a valid HTTP or HTTPS URL' })
    return z.NEVER
  })
const inputSchema = z.object({
  title: titleSchema.optional(),
  url: urlSchema,
  folderId: z.string().min(1).nullable().optional()
})
export function browserBookmarkTree(): BrowserBookmarkTree {
  return {
    bookmarks: store.get('bookmarks').map((item) => ({ ...item, folderId: item.folderId ?? null })),
    folders: store.get('folders') ?? []
  }
}
function assertFolder(id: string | null | undefined): void {
  if (id && !browserBookmarkTree().folders.some((folder) => folder.id === id))
    throw new Error('Bookmark folder not found')
}
export function listBrowserBookmarks(query = '', folderId?: string | null): BrowserBookmark[] {
  assertFolder(folderId)
  const text = query.trim().toLocaleLowerCase()
  return browserBookmarkTree().bookmarks.filter(
    (item) =>
      (folderId === undefined || item.folderId === folderId) &&
      (!text || `${item.title}\n${item.url}`.toLocaleLowerCase().includes(text))
  )
}
export function getBrowserBookmark(id: string): BrowserBookmark {
  const item = listBrowserBookmarks().find((item) => item.id === id)
  if (!item) throw new Error(`Bookmark not found: ${id}`)
  return item
}
function write(bookmarks: BrowserBookmark[], folders = browserBookmarkTree().folders): void {
  store.set({ bookmarks, folders })
  events.emit('changed', bookmarks)
}
export function onBrowserBookmarksChanged(
  listener: (items: BrowserBookmark[]) => void
): () => void {
  events.on('changed', listener)
  return () => {
    events.off('changed', listener)
  }
}
export function saveBrowserBookmark(input: BrowserBookmarkInput): BrowserBookmark {
  const parsed = inputSchema.parse(input)
  assertFolder(parsed.folderId)
  const items = listBrowserBookmarks()
  const existing = items.find((item) => item.url === parsed.url)
  if (existing)
    return updateBrowserBookmark(existing.id, {
      title: parsed.title ?? existing.title,
      ...(parsed.folderId !== undefined ? { folderId: parsed.folderId } : {})
    })
  if (items.length >= 500) throw new Error('Bookmark limit reached (500)')
  const now = Date.now()
  const item = {
    id: randomUUID(),
    title: parsed.title ?? new URL(parsed.url).hostname,
    url: parsed.url,
    folderId: parsed.folderId ?? null,
    createdAt: now,
    updatedAt: now
  }
  write([...items, item])
  return item
}
export function updateBrowserBookmark(
  id: string,
  patch: Partial<BrowserBookmarkInput>
): BrowserBookmark {
  const parsed = inputSchema
    .partial()
    .refine(
      (value) =>
        value.title !== undefined || value.url !== undefined || value.folderId !== undefined,
      'Provide a title, URL or folderId to update'
    )
    .parse(patch)
  assertFolder(parsed.folderId)
  const existing = getBrowserBookmark(id)
  const items = listBrowserBookmarks()
  if (parsed.url && items.some((item) => item.id !== id && item.url === parsed.url))
    throw new Error('This URL is already bookmarked')
  const item = {
    ...existing,
    title: parsed.title ?? existing.title,
    url: parsed.url ?? existing.url,
    folderId: parsed.folderId === undefined ? existing.folderId : parsed.folderId,
    updatedAt: Date.now()
  }
  write(items.map((entry) => (entry.id === id ? item : entry)))
  return item
}
export function deleteBrowserBookmark(id: string): void {
  getBrowserBookmark(id)
  write(listBrowserBookmarks().filter((item) => item.id !== id))
}

const folderSchema = z.object({
  name: z.string().trim().min(1).max(80),
  parentId: z.string().min(1).nullable().optional()
})
function validateFolders(folders: BrowserBookmarkFolder[]): void {
  const siblings = new Set<string>()
  for (const folder of folders) {
    const key = JSON.stringify([folder.parentId, folder.name.toLocaleLowerCase()])
    if (siblings.has(key))
      throw new Error('A folder with this name already exists in this directory')
    siblings.add(key)
    const path = bookmarkFolderPath(folder.id, folders)
    if (path[0]?.parentId !== null)
      throw new Error('Cannot move a folder into itself or one of its descendants')
    if (path.length > 8) throw new Error('Bookmark folders support up to 8 levels')
  }
}
export function createBrowserBookmarkFolder(
  input: BrowserBookmarkFolderInput
): BrowserBookmarkFolder {
  const parsed = folderSchema.parse(input)
  assertFolder(parsed.parentId)
  const tree = browserBookmarkTree()
  if (tree.folders.length >= 200) throw new Error('Folder limit reached (200)')
  const folder = { id: randomUUID(), name: parsed.name, parentId: parsed.parentId ?? null }
  const folders = [...tree.folders, folder]
  validateFolders(folders)
  write(tree.bookmarks, folders)
  return folder
}
export function updateBrowserBookmarkFolder(
  id: string,
  input: Partial<BrowserBookmarkFolderInput>
): BrowserBookmarkFolder {
  z.string().min(1).parse(id)
  const parsed = folderSchema
    .partial()
    .refine(
      (value) => value.name !== undefined || value.parentId !== undefined,
      'Provide a name or parentId to update'
    )
    .parse(input)
  assertFolder(id)
  assertFolder(parsed.parentId)
  const tree = browserBookmarkTree()
  const previous = tree.folders.find((folder) => folder.id === id)!
  const folder = {
    ...previous,
    ...parsed,
    parentId: parsed.parentId === undefined ? previous.parentId : parsed.parentId
  }
  const folders = tree.folders.map((item) => (item.id === id ? folder : item))
  validateFolders(folders)
  write(tree.bookmarks, folders)
  return folder
}
export function deleteBrowserBookmarkFolder(id: string): void {
  z.string().min(1).parse(id)
  assertFolder(id)
  const tree = browserBookmarkTree()
  if (
    tree.bookmarks.some((item) => item.folderId === id) ||
    tree.folders.some((folder) => folder.parentId === id)
  )
    throw new Error('Only empty folders can be deleted. Move or delete their contents first.')
  write(
    tree.bookmarks,
    tree.folders.filter((folder) => folder.id !== id)
  )
}
