import { useEffect, useEffectEvent, useState } from 'react'
import {
  Bookmark,
  Star,
  Pencil,
  Trash2,
  Plus,
  Globe,
  Search,
  Folder,
  FolderPlus,
  ArrowLeft
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { BrowserTab } from '@shared/browser'
import type { BrowserBookmarkTree } from '@shared/browserBookmarks'
import { bookmarkFolderPath } from '@shared/browserBookmarks'
import { BookmarkFolderSelect } from './BookmarkFolderSelect'
import { IconButton } from '@/components/ui/IconButton'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ATTextField } from '@/components/form/Fields'
import { ATField, Button } from '@/components/form/Buttons'
import { errorMessage } from '@shared/error'

export function BrowserBookmarks({
  current,
  onOpen,
  onError
}: {
  current?: BrowserTab
  onOpen: (url: string) => void
  onError: (message: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [tree, setTree] = useState<BrowserBookmarkTree>({ bookmarks: [], folders: [] })
  const { bookmarks: items, folders } = tree
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null)
  const folderId = folders.some((folder) => folder.id === selectedFolder) ? selectedFolder : null
  const path = bookmarkFolderPath(folderId, folders)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<{
    id?: string
    title: string
    url: string
    folderId?: string | null
  } | null>(null)
  const [folderDraft, setFolderDraft] = useState<{
    id?: string
    name: string
    parentId: string | null
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const report = useEffectEvent((value: unknown) => onError(errorMessage(value)))
  useEffect(() => {
    let live = true,
      revision = 0
    const off = window.aterm.browser.bookmarks.onTreeChanged((next) => {
      revision++
      setTree(next)
      setLoading(false)
      setLoadError(null)
    })
    void window.aterm.browser.bookmarks
      .tree()
      .then((next) => {
        if (live && revision === 0) setTree(next)
      })
      .catch((value) => {
        if (live) {
          setLoadError(errorMessage(value))
          report(value)
        }
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
      off()
    }
  }, [retry])
  const saved = items.find((item) => item.url === current?.url)
  const save = async (input: {
    id?: string
    title: string
    url: string
    folderId?: string | null
  }): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if (input.id)
        await window.aterm.browser.bookmarks.update(input.id, {
          title: input.title,
          url: input.url,
          folderId: input.folderId ?? null
        })
      else
        await window.aterm.browser.bookmarks.save({
          title: input.title,
          url: input.url,
          folderId: input.folderId ?? null
        })
      setDraft(null)
    } catch (value) {
      setError(errorMessage(value))
      setOpen(true)
    } finally {
      setBusy(false)
    }
  }
  const saveFolder = async (): Promise<void> => {
    if (!folderDraft || busy) return
    setBusy(true)
    setError(null)
    try {
      if (folderDraft.id)
        await window.aterm.browser.bookmarks.updateFolder(folderDraft.id, {
          name: folderDraft.name,
          parentId: folderDraft.parentId
        })
      else
        await window.aterm.browser.bookmarks.createFolder({
          name: folderDraft.name,
          parentId: folderDraft.parentId
        })
      setFolderDraft(null)
    } catch (value) {
      setError(errorMessage(value))
    } finally {
      setBusy(false)
    }
  }
  const removeFolder = async (id: string): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await window.aterm.browser.bookmarks.deleteFolder(id)
    } catch (value) {
      setError(errorMessage(value))
    } finally {
      setBusy(false)
    }
  }
  const search = query.trim().toLocaleLowerCase()
  const folderPath = (id: string | null | undefined): string =>
    [
      t('browser.bookmarkRoot'),
      ...bookmarkFolderPath(id, folders).map((folder) => folder.name)
    ].join(' / ')
  const visible = items.filter((item) =>
    search
      ? `${item.title}\n${item.url}`.toLocaleLowerCase().includes(search)
      : (item.folderId ?? null) === folderId
  )
  const visibleFolders = folders
    .filter((folder) =>
      search
        ? folderPath(folder.id).toLocaleLowerCase().includes(search)
        : folder.parentId === folderId
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <>
      <IconButton
        icon={Star}
        title={t(saved ? 'browser.editBookmark' : 'browser.saveBookmark')}
        selected={!!saved}
        className={saved ? 'text-warn hover:text-warn [&_svg]:fill-current' : undefined}
        aria-pressed={!!saved}
        disabled={
          !current ||
          !/^https?:\/\//i.test(current.url) ||
          current.loading ||
          current.controlling ||
          busy ||
          loading ||
          !!loadError
        }
        onClick={() => {
          if (saved) {
            setFolderDraft(null)
            setDraft(saved)
            setError(null)
            setOpen(true)
          } else if (current) {
            setFolderDraft(null)
            setDraft({ title: current.title.slice(0, 200), url: current.url, folderId })
            setError(null)
            setOpen(true)
          }
        }}
      />
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (busy) return
          setOpen(next)
          if (!next) {
            setDraft(null)
            setFolderDraft(null)
            setError(null)
          }
        }}
      >
        <PopoverTrigger asChild>
          <IconButton icon={Bookmark} title={t('browser.bookmarks')} selected={open} />
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-96 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-6rem)] overflow-y-auto"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-title font-semibold">
              {t(
                folderDraft
                  ? folderDraft.id
                    ? 'browser.editBookmarkFolder'
                    : 'browser.newBookmarkFolder'
                  : draft
                    ? draft.id
                      ? 'browser.editBookmark'
                      : 'browser.newBookmark'
                    : 'browser.bookmarks'
              )}
            </h2>
            {!draft && !folderDraft && (
              <div className="flex gap-1">
                <IconButton
                  icon={FolderPlus}
                  title={t('browser.newBookmarkFolder')}
                  disabled={busy || loading || !!loadError}
                  onClick={() => {
                    setFolderDraft({ name: '', parentId: folderId })
                    setError(null)
                  }}
                />
                <IconButton
                  icon={Plus}
                  title={t('browser.newBookmark')}
                  disabled={busy || loading || !!loadError}
                  onClick={() => {
                    setDraft({ title: '', url: '', folderId })
                    setError(null)
                  }}
                />
              </div>
            )}
          </div>
          {folderDraft ? (
            <div className="space-y-3">
              <ATField title={t('browser.bookmarkFolderName')}>
                <ATTextField
                  value={folderDraft.name}
                  maxLength={80}
                  autoFocus
                  disabled={busy}
                  onChange={(name) => setFolderDraft({ ...folderDraft, name })}
                />
              </ATField>
              <ATField title={t('browser.bookmarkParent')}>
                <BookmarkFolderSelect
                  folders={folders}
                  value={folderDraft.parentId}
                  excludeId={folderDraft.id}
                  disabled={busy}
                  label={t('browser.bookmarkParent')}
                  onChange={(parentId) => setFolderDraft({ ...folderDraft, parentId })}
                />
              </ATField>
              <div className="flex justify-end gap-2">
                <Button
                  title={t('common.cancel')}
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setFolderDraft(null)
                    setError(null)
                  }}
                />
                <Button
                  title={t('common.save')}
                  disabled={busy || !folderDraft.name.trim()}
                  onClick={() => void saveFolder()}
                />
              </div>
            </div>
          ) : draft ? (
            <div className="space-y-3">
              <ATField title={t('browser.bookmarkTitle')}>
                <ATTextField
                  value={draft.title}
                  autoFocus
                  disabled={busy}
                  onChange={(title) => setDraft({ ...draft, title })}
                />
              </ATField>
              <ATField title={t('browser.address')}>
                <ATTextField
                  value={draft.url}
                  className="font-mono"
                  placeholder="https://"
                  disabled={busy}
                  onChange={(url) => setDraft({ ...draft, url })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && draft.title.trim() && draft.url.trim())
                      void save(draft)
                  }}
                />
              </ATField>
              <ATField title={t('browser.bookmarkFolder')}>
                <BookmarkFolderSelect
                  folders={folders}
                  value={draft.folderId ?? null}
                  disabled={busy}
                  label={t('browser.bookmarkFolder')}
                  onChange={(folderId) => setDraft({ ...draft, folderId })}
                />
              </ATField>
              <div className="flex justify-end gap-2">
                <Button
                  title={t('common.cancel')}
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setDraft(null)
                    setError(null)
                  }}
                />
                <Button
                  title={t('common.save')}
                  disabled={busy || !draft.title.trim() || !draft.url.trim()}
                  onClick={() => {
                    void save(draft)
                  }}
                />
              </div>
            </div>
          ) : (
            <>
              <div className="mb-3 flex items-center gap-2">
                <Search size={14} className="shrink-0 text-muted" />
                <ATTextField
                  value={query}
                  onChange={setQuery}
                  aria-label={t('browser.searchBookmarks')}
                  placeholder={t('browser.searchBookmarks')}
                />
              </div>
              <nav
                aria-label={t('browser.bookmarkPath')}
                className="mb-2 flex items-center gap-1 text-minor"
              >
                <IconButton
                  icon={ArrowLeft}
                  title={t('browser.bookmarkUp')}
                  disabled={!folderId || busy}
                  onClick={() => {
                    setSelectedFolder(path.at(-1)?.parentId ?? null)
                    setQuery('')
                    setError(null)
                  }}
                />
                <button
                  type="button"
                  className="shrink-0 cursor-pointer rounded px-1 py-1 text-muted hover:text-fg focus-visible:outline focus-visible:outline-at-accent"
                  onClick={() => {
                    setSelectedFolder(null)
                    setQuery('')
                    setError(null)
                  }}
                >
                  {t('browser.bookmarkRoot')}
                </button>
                {folderId && (
                  <span className="min-w-0 truncate text-fg" title={folderPath(folderId)}>
                    / {path.map((folder) => folder.name).join(' / ')}
                  </span>
                )}
              </nav>
              <div className="max-h-80 overflow-y-auto">
                {loading && (
                  <p role="status" className="py-6 text-center text-body text-muted">
                    {t('browser.bookmarksLoading')}
                  </p>
                )}
                {loadError && (
                  <div className="space-y-2 py-3">
                    <p role="alert" className="break-words text-minor text-danger">
                      {loadError}
                    </p>
                    <Button
                      title={t('common.retry')}
                      variant="ghost"
                      onClick={() => {
                        setLoadError(null)
                        setLoading(true)
                        setRetry((value) => value + 1)
                      }}
                    />
                  </div>
                )}
                {!loading && !loadError && visible.length === 0 && visibleFolders.length === 0 && (
                  <p className="py-6 text-center text-body text-muted">
                    {t(search ? 'browser.noBookmarksMatch' : 'browser.bookmarkFolderEmpty')}
                  </p>
                )}
                {visibleFolders.map((folder) => {
                  const count =
                    items.filter((item) => item.folderId === folder.id).length +
                    folders.filter((item) => item.parentId === folder.id).length
                  return (
                    <div
                      key={folder.id}
                      className="flex items-center gap-1 rounded-lg hover:bg-hover"
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg p-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-at-accent"
                        title={folderPath(folder.id)}
                        onClick={() => {
                          setSelectedFolder(folder.id)
                          setQuery('')
                          setError(null)
                        }}
                      >
                        <Folder size={14} className="shrink-0 text-muted" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body text-fg">{folder.name}</span>
                          {search && (
                            <span className="block truncate text-caption text-muted">
                              {folderPath(folder.parentId)}
                            </span>
                          )}
                        </span>
                        <span className="text-caption text-muted">{count}</span>
                      </button>
                      <IconButton
                        icon={Pencil}
                        title={t('browser.editBookmarkFolder')}
                        disabled={busy}
                        onClick={() => {
                          setFolderDraft(folder)
                          setError(null)
                        }}
                      />
                      <IconButton
                        icon={Trash2}
                        title={t(
                          count ? 'browser.bookmarkFolderNotEmpty' : 'browser.deleteBookmarkFolder'
                        )}
                        disabled={busy || count > 0}
                        onClick={() => void removeFolder(folder.id)}
                      />
                    </div>
                  )
                })}
                {visible.map((item) => (
                  <div key={item.id} className="flex items-center gap-1 rounded-lg hover:bg-hover">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg p-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-at-accent"
                      title={item.url}
                      onClick={() => {
                        setOpen(false)
                        onOpen(item.url)
                      }}
                    >
                      <Globe size={14} className="shrink-0 text-muted" />
                      <span className="min-w-0">
                        <span className="block truncate text-body text-fg">{item.title}</span>
                        <span className="block truncate font-mono text-caption text-muted">
                          {item.url}
                        </span>
                        {search && (
                          <span className="block truncate text-caption text-muted">
                            {folderPath(item.folderId)}
                          </span>
                        )}
                      </span>
                    </button>
                    <IconButton
                      icon={Pencil}
                      title={t('browser.editBookmark')}
                      disabled={busy}
                      onClick={() => {
                        setDraft(item)
                        setError(null)
                      }}
                    />
                    <IconButton
                      icon={Trash2}
                      title={t('browser.deleteBookmark')}
                      disabled={busy}
                      onClick={() => {
                        setBusy(true)
                        setError(null)
                        void window.aterm.browser.bookmarks
                          .delete(item.id)
                          .catch((value) => setError(errorMessage(value)))
                          .finally(() => setBusy(false))
                      }}
                    />
                  </div>
                ))}
              </div>
            </>
          )}
          {error && (
            <p
              role="alert"
              className="mt-3 max-h-24 overflow-y-auto select-text break-words text-minor text-danger"
            >
              {error}
            </p>
          )}
        </PopoverContent>
      </Popover>
    </>
  )
}
