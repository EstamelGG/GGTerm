export interface BrowserBookmark {
  id: string
  title: string
  url: string
  folderId?: string | null
  createdAt: number
  updatedAt: number
}
export interface BrowserBookmarkInput {
  title?: string
  url: string
  folderId?: string | null
}

export interface BrowserBookmarkFolder {
  id: string
  name: string
  parentId: string | null
}
export interface BrowserBookmarkTree {
  bookmarks: BrowserBookmark[]
  folders: BrowserBookmarkFolder[]
}
export interface BrowserBookmarkFolderInput {
  name: string
  parentId?: string | null
}

export function bookmarkFolderPath(
  id: string | null | undefined,
  folders: BrowserBookmarkFolder[]
): BrowserBookmarkFolder[] {
  const path: BrowserBookmarkFolder[] = []
  const seen = new Set<string>()
  while (id && !seen.has(id)) {
    seen.add(id)
    const folder = folders.find((item) => item.id === id)
    if (!folder) break
    path.unshift(folder)
    id = folder.parentId
  }
  return path
}
