import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ellipsis, FolderOpen } from 'lucide-react'
import type { AccountTestInput } from '@shared/connectionTest'
import { accountDisplayName } from '@shared/hostAccounts'
import type { LocalSshKey } from '@shared/types'
import { errorMessage } from '@shared/error'
import { ATField, Button } from '@/components/form/Buttons'
import { ATTextField } from '@/components/form/Fields'
import { SecretEditor, SecretField } from '@/components/form/Secrets'
import { Switch } from '@/components/form/Switch'
import { SegmentedControl } from '@/components/ui/ChoiceChip'
import { IconButton } from '@/components/ui/IconButton'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'

const accountAuthKey = {
  password: 'conn.form.authPassword',
  privateKey: 'conn.form.authPrivateKey',
  manual: 'conn.form.authManual'
} as const

export function AccountAuthLabel({
  type
}: {
  type: AccountTestInput['authType']
}): React.JSX.Element {
  const { t } = useTranslation()
  return <>{t(accountAuthKey[type])}</>
}

export function HostAccounts({
  accounts,
  defaultId,
  disabled,
  onAdd,
  onEdit,
  onDefault,
  onRemove,
  focusId
}: {
  accounts: AccountTestInput[]
  defaultId: string
  disabled: boolean
  onAdd: () => void
  onEdit: (account: AccountTestInput) => void
  onDefault: (id: string) => void
  onRemove: (id: string) => void
  focusId?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  const listRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!focusId) return
    const row = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[data-account-id]') ?? []
    ).find((item) => item.dataset.accountId === focusId)
    ;(
      row?.querySelector<HTMLButtonElement>('button') ??
      listRef.current?.querySelector<HTMLButtonElement>('button')
    )?.focus()
  }, [focusId])
  const visible = accounts.filter((account) =>
    `${account.alias ?? ''} ${account.username}`.toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <section
      ref={listRef}
      className="flex h-full min-h-0 flex-col"
      aria-label={t('conn.accounts.title')}
    >
      <div className="flex shrink-0 flex-col gap-2 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-body font-medium text-fg">
            {t('conn.accounts.count', { count: accounts.length })}
          </h3>
          <Button
            variant="ghost"
            title={t('conn.accounts.add')}
            disabled={disabled || accounts.length >= 50}
            onClick={onAdd}
          />
        </div>
        <p className="text-minor text-muted">{t('conn.accounts.listHint')}</p>
        {accounts.length > 6 && (
          <ATTextField
            value={query}
            onChange={setQuery}
            placeholder={t('conn.accounts.search')}
            aria-label={t('conn.accounts.search')}
          />
        )}
      </div>
      <ul
        className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line"
        aria-label={t('conn.accounts.list')}
      >
        {visible.map((account) => (
          <li key={account.id} data-account-id={account.id} className="py-2.5">
            <div className="flex items-center gap-3">
              <span className="w-5 shrink-0 text-right text-minor text-muted">
                {accounts.indexOf(account) + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 text-body text-fg">
                  <span
                    className="min-w-0 truncate font-medium"
                    title={accountDisplayName(account)}
                  >
                    {accountDisplayName(account)}
                  </span>
                  {account.id === defaultId && (
                    <span className="text-minor text-muted">{t('conn.accounts.default')}</span>
                  )}
                </div>
                <p className="flex flex-wrap gap-x-2 text-minor text-muted">
                  {account.alias && <span>{account.username}</span>}
                  <span>{t(accountAuthKey[account.authType])}</span>
                  {account.authType !== 'manual' &&
                    !(account.authType === 'password' ? account.password : account.privateKey) && (
                      <span>{t('conn.accounts.noSecret')}</span>
                    )}
                </p>
              </div>
              <Button
                variant="ghost"
                title={t('common.edit')}
                disabled={disabled}
                onClick={() => onEdit(account)}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    icon={Ellipsis}
                    disabled={disabled}
                    aria-label={t('conn.accounts.actions', { name: accountDisplayName(account) })}
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={account.id === defaultId}
                    onSelect={() => onDefault(account.id)}
                  >
                    {t('conn.accounts.makeDefault')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={accounts.length === 1}
                    onSelect={() => setDeleting(account.id)}
                  >
                    {t('conn.accounts.remove')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {deleting === account.id && (
              <div
                className="mt-2 flex flex-col gap-2 rounded-md border border-line bg-raised p-2.5"
                role="group"
                aria-label={t('conn.accounts.confirmRemove')}
              >
                <p className="break-words text-body text-fg">
                  {t('conn.accounts.removePrompt', { name: accountDisplayName(account) })}
                </p>
                {account.id === defaultId && (
                  <p className="text-minor text-muted">
                    {t('conn.accounts.defaultReplacement', {
                      name: accountDisplayName(accounts.find((item) => item.id !== account.id)!)
                    })}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    title={t('common.cancel')}
                    disabled={disabled}
                    onClick={() => setDeleting(null)}
                  />
                  <Button
                    variant="danger"
                    title={t('conn.accounts.confirmRemove')}
                    disabled={disabled}
                    onClick={() => {
                      onRemove(account.id)
                      setDeleting(null)
                    }}
                  />
                </div>
              </div>
            )}
          </li>
        ))}
        {!visible.length && (
          <li className="py-6 text-center text-body text-muted">{t('conn.accounts.noMatch')}</li>
        )}
      </ul>
    </section>
  )
}

export function HostAccountEditor({
  value,
  onChange,
  isDefault,
  currentDefault,
  onDefault,
  onBusy
}: {
  value: AccountTestInput
  onChange: (value: AccountTestInput) => void
  isDefault: boolean
  currentDefault: boolean
  onDefault: (value: boolean) => void
  onBusy: (busy: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const fileRef = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [keys, setKeys] = useState<LocalSshKey[] | null>(null)
  const [showKeys, setShowKeys] = useState(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const read = async (action: () => Promise<void>): Promise<void> => {
    setError(null)
    setLoading(true)
    onBusy(true)
    try {
      await action()
    } catch (err) {
      if (alive.current) setError(errorMessage(err))
    } finally {
      if (alive.current) {
        setLoading(false)
        onBusy(false)
      }
    }
  }
  const importFile = (file: File): void => {
    void read(async () => {
      if (file.size > 256 * 1024) throw new Error(t('conn.accounts.keyTooLarge'))
      const privateKey = await file.text()
      if (alive.current) onChange({ ...value, privateKey })
    })
  }
  return (
    <fieldset disabled={loading} className="flex min-w-0 flex-col gap-2.5">
      <p className="text-minor text-muted">{t('conn.accounts.draftHint')}</p>
      <div className="grid grid-cols-2 gap-2">
        <ATField title={t('conn.form.username')} required>
          <ATTextField
            autoFocus
            value={value.username}
            onChange={(username) => onChange({ ...value, username })}
          />
        </ATField>
        <ATField title={t('conn.accounts.alias')}>
          <ATTextField
            value={value.alias ?? ''}
            maxLength={80}
            placeholder={t('conn.accounts.aliasPlaceholder')}
            onChange={(alias) => onChange({ ...value, alias })}
          />
        </ATField>
      </div>
      <ATField title={t('conn.form.authMethod')}>
        <SegmentedControl
          value={value.authType}
          onChange={(authType) => {
            onChange({ ...value, authType })
            setShowKeys(false)
            setError(null)
          }}
          options={Object.entries(accountAuthKey).map(([id, key]) => ({
            value: id as AccountTestInput['authType'],
            label: t(key)
          }))}
        />
      </ATField>
      {value.authType === 'password' && (
        <ATField title={t('conn.form.loginPassword')}>
          <SecretField
            value={value.password}
            onChange={(password) => onChange({ ...value, password })}
          />
        </ATField>
      )}
      {value.authType === 'privateKey' && (
        <>
          <ATField
            title={t('conn.form.privateKey')}
            hint={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    icon={FolderOpen}
                    disabled={loading}
                    aria-label={t('conn.form.importKey')}
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => fileRef.current?.click()}>
                    {t('conn.form.importKey')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      void read(async () => {
                        const privateKey = await navigator.clipboard.readText()
                        if (alive.current) onChange({ ...value, privateKey })
                      })
                    }
                  >
                    {t('conn.form.pasteKey')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setShowKeys(true)
                      void read(async () => {
                        const next = await window.aterm.localSsh.listKeys()
                        if (alive.current) setKeys(next)
                      })
                    }}
                  >
                    {t('conn.form.localKeys')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            }
          >
            <SecretEditor
              value={value.privateKey}
              onChange={(privateKey) => onChange({ ...value, privateKey })}
              placeholder={t('conn.form.privateKeyPlaceholder')}
              minHeight={96}
            />
          </ATField>
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) importFile(file)
              event.target.value = ''
            }}
          />
          {showKeys && (
            <div className="max-h-24 overflow-y-auto rounded-md border border-line">
              {loading ? (
                <p role="status" className="p-2 text-minor text-muted">
                  {t('conn.form.loadingKeys')}
                </p>
              ) : keys?.length ? (
                keys.map((key) => (
                  <button
                    type="button"
                    key={key.path}
                    className="block w-full cursor-pointer px-2.5 py-2 text-left text-body text-fg hover:bg-hover focus-visible:outline focus-visible:outline-at-accent"
                    onClick={() =>
                      void read(async () => {
                        const privateKey = await window.aterm.localSsh.readKey(key.path)
                        if (alive.current) {
                          onChange({ ...value, privateKey })
                          setShowKeys(false)
                        }
                      })
                    }
                  >
                    {key.name}
                  </button>
                ))
              ) : (
                <p className="p-2 text-minor text-muted">{t('conn.form.noLocalKeys')}</p>
              )}
            </div>
          )}
          <ATField title={t('conn.form.passphrase')}>
            <SecretField
              value={value.passphrase}
              onChange={(passphrase) => onChange({ ...value, passphrase })}
            />
          </ATField>
        </>
      )}
      {value.authType === 'manual' && (
        <p className="text-minor text-muted">{t('conn.form.manualHint')}</p>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-line pt-3 text-body text-fg">
        <span>{t('conn.accounts.useDefault')}</span>
        <Switch
          label={t('conn.accounts.useDefault')}
          on={isDefault}
          disabled={currentDefault}
          onChange={onDefault}
        />
      </div>
      {error && (
        <p role="alert" className="break-words text-minor text-danger">
          {error}
        </p>
      )}
    </fieldset>
  )
}
