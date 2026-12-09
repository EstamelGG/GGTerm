import { useTranslation } from 'react-i18next'
import type { BrowserBookmarkFolder } from '@shared/browserBookmarks'
import { bookmarkFolderPath } from '@shared/browserBookmarks'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export function BookmarkFolderSelect({
  folders,
  value,
  onChange,
  label,
  disabled,
  excludeId
}: {
  folders: BrowserBookmarkFolder[]
  value: string | null
  onChange: (value: string | null) => void
  label: string
  disabled: boolean
  excludeId?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const options = folders
    .filter(
      (folder) => !bookmarkFolderPath(folder.id, folders).some((item) => item.id === excludeId)
    )
    .map((folder) => ({
      ...folder,
      path: bookmarkFolderPath(folder.id, folders)
        .map((item) => item.name)
        .join(' / ')
    }))
    .sort((a, b) => a.path.localeCompare(b.path))
  return (
    <Select
      value={value ?? '__root__'}
      onValueChange={(id) => onChange(id === '__root__' ? null : id)}
      disabled={disabled}
    >
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__root__">{t('browser.bookmarkRoot')}</SelectItem>
        {options.map((folder) => (
          <SelectItem key={folder.id} value={folder.id}>
            {folder.path}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
