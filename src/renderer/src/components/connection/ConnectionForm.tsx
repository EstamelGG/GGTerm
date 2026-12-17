import { DEVICE_TYPES, isNetworkDevice, type DeviceType } from '@shared/device'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Ellipsis, Server, Settings2, Users, X } from 'lucide-react'
import type { AuthType, HostConnection } from '@shared/types'
import type { AccountTestInput } from '@shared/connectionTest'
import { accountDisplayName, emptyAccountSecrets, hostAccounts } from '@shared/hostAccounts'
import { ConnectionChecks } from './ConnectionChecks'
import { HostAccounts, HostAccountEditor } from './HostAccounts'
import { cn } from '@/lib/utils'
import { errorMessage } from '@shared/error'
import { flattenGroups } from '@shared/groupTree'
import { useConnectionsStore } from '@/stores/connections'
import { ATField, Button } from '@/components/form/Buttons'
import { ATNumberField, ATTextArea, ATTextField } from '@/components/form/Fields'
import { Switch } from '@/components/form/Switch'
import { DialogShell } from '@/components/ui/DialogShell'
import { IconButton } from '@/components/ui/IconButton'
import { ChoiceChip } from '@/components/ui/ChoiceChip'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export type FormPayload =
  { kind: 'create'; groupId: string | null } | { kind: 'edit'; conn: HostConnection }

type FormTab = 'basic' | 'accounts' | 'conn' | 'other' | 'checks'

const TAB_ITEMS = [
  { id: 'basic', key: 'conn.tabBasic', icon: Server },
  { id: 'accounts', key: 'conn.accounts.tab', icon: Users },
  { id: 'conn', key: 'conn.tabConn', icon: Settings2 },
  { id: 'other', key: 'conn.tabOther', icon: Ellipsis },
  { id: 'checks', key: 'conn.checks.tab', icon: Settings2 }
] as const satisfies { id: FormTab; key: string; icon: typeof Server }[]

export function ConnectionForm({
  payload,
  onDismiss
}: {
  payload: FormPayload
  onDismiss: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const groups = useConnectionsStore((s) => s.groups)
  const create = useConnectionsStore((s) => s.create)
  const update = useConnectionsStore((s) => s.update)

  const editing = payload.kind === 'edit' ? payload.conn : null

  // 挂载时按 payload 初始化（对照 hydrate；凭据异步回填在下方 effect）
  const init = useMemo(() => {
    if (payload.kind === 'create') {
      return {
        name: '',
        host: '',
        port: 22,
        username: 'root',
        auth: 'password' as AuthType,
        groupId: payload.groupId ?? 'none',
        timeout: 20000,
        keepalive: 5000,
        initCommand: '',
        initDir: '',
        perfDisabled: false,
        strictKex: false,
        jumps: [] as (string | null)[]
      }
    }
    const c = payload.conn
    return {
      name: c.name,
      host: c.host,
      port: c.port,
      username: c.username,
      auth: c.authType,
      groupId: c.groupId ?? 'none',
      timeout: c.connectTimeout,
      keepalive: c.keepaliveInterval,
      initCommand: c.initCommand ?? '',
      initDir: c.initDir ?? '',
      perfDisabled: c.perfDisabled ?? false,
      strictKex: c.strictKex ?? false,
      jumps: (c.jumpHostIds ?? []) as (string | null)[]
    }
  }, [payload])

  const [deviceType, setDeviceType] = useState<DeviceType | undefined>(editing?.deviceType)
  const networkDevice = isNetworkDevice({ deviceType })
  const [name, setName] = useState(init.name)
  const [host, setHost] = useState(init.host)
  const [port, setPort] = useState(init.port)
  const [accounts, setAccounts] = useState<AccountTestInput[]>(() =>
    hostAccounts(editing ?? { username: init.username, authType: init.auth }).map((account) => ({
      ...account,
      ...emptyAccountSecrets()
    }))
  )
  const [defaultAccountId, setDefaultAccountId] = useState(
    editing?.defaultAccountId ?? accounts[0].id
  )
  const [accountDraft, setAccountDraft] = useState<{
    value: AccountTestInput
    isNew: boolean
    isDefault: boolean
  } | null>(null)
  const [accountBusy, setAccountBusy] = useState(false)
  const [accountFocusId, setAccountFocusId] = useState<string>()
  const defaultAccount = accounts.find((account) => account.id === defaultAccountId) ?? accounts[0]
  const addAccount = (): void => {
    setAccountFocusId('new')
    setAccountDraft({
      value: {
        id: crypto.randomUUID(),
        username: '',
        authType: 'password',
        ...emptyAccountSecrets()
      },
      isNew: true,
      isDefault: false
    })
  }
  const editAccount = (account: AccountTestInput): void => {
    setAccountFocusId(account.id)
    setAccountDraft({
      value: { ...account },
      isNew: false,
      isDefault: account.id === defaultAccountId
    })
  }
  const applyAccount = (): void => {
    if (!accountDraft?.value.username.trim() || accountBusy) return
    const value = { ...accountDraft.value, username: accountDraft.value.username.trim() }
    setAccounts((current) =>
      accountDraft.isNew
        ? [...current, value]
        : current.map((account) => (account.id === value.id ? value : account))
    )
    if (accountDraft.isDefault) setDefaultAccountId(value.id)
    setAccountFocusId(value.id)
    setAccountDraft(null)
  }
  const removeAccount = (id: string): void => {
    if (accounts.length === 1) return
    const remaining = accounts.filter((account) => account.id !== id)
    setAccounts(remaining)
    if (defaultAccountId === id) setDefaultAccountId(remaining[0].id)
  }
  const [groupId, setGroupId] = useState<string>(init.groupId)
  const [timeout, setTimeoutMs] = useState(init.timeout)
  const [keepalive, setKeepalive] = useState(init.keepalive)
  const [initCommand, setInitCommand] = useState(init.initCommand)
  const [initDir, setInitDir] = useState(init.initDir)
  const [perfDisabled, setPerfDisabled] = useState(init.perfDisabled)
  const [strictKex, setStrictKex] = useState(init.strictKex)
  /** 跳板链（行序即链序，最外层在前；null = 未选择占位行） */
  const [jumps, setJumps] = useState<(string | null)[]>(init.jumps)
  const [testing, setTesting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hydrated, setHydrated] = useState(!editing)
  const [secretRetry, setSecretRetry] = useState(0)
  const [tab, setTab] = useState<FormTab>('basic')
  const testTarget = useMemo(
    () => ({
      host: host.trim(),
      port,
      connectTimeout: timeout,
      strictKex,
      jumpHostIds: [...new Set(jumps.filter((j): j is string => !!j && j !== editing?.id))]
    }),
    [host, port, timeout, strictKex, jumps, editing?.id]
  )

  useEffect(() => {
    if (payload.kind !== 'edit') return
    let alive = true
    window.aterm.secrets
      .load(payload.conn.id)
      .then((s) => {
        if (!alive) return
        setAccounts(
          hostAccounts(payload.conn).map((account) => ({
            ...account,
            ...(s.accounts?.[account.id] ??
              (account.id === (payload.conn.defaultAccountId ?? 'default')
                ? {
                    password: s.password,
                    privateKey: s.privateKey,
                    passphrase: s.passphrase
                  }
                : emptyAccountSecrets()))
          }))
        )
        setHydrated(true)
        setError(null)
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err))
      })
    return () => {
      alive = false
    }
  }, [payload, secretRetry])

  const canSave =
    hydrated &&
    !busy &&
    !testing &&
    !accountDraft &&
    name.trim() !== '' &&
    host.trim() !== '' &&
    accounts.every((account) => account.username.trim() !== '') &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535

  const persist = async (): Promise<void> => {
    if (!canSave) return
    setBusy(true)
    setError(null)
    const gid = groupId === 'none' ? null : groupId
    const defaultAccount =
      accounts.find((account) => account.id === defaultAccountId) ?? accounts[0]
    const accountSecrets = Object.fromEntries(
      accounts.map((account) => [
        account.id,
        account.authType === 'manual'
          ? emptyAccountSecrets()
          : {
              password: account.password,
              privateKey: account.privateKey,
              passphrase: account.passphrase
            }
      ])
    )
    const secrets = { ...accountSecrets[defaultAccount.id], accounts: accountSecrets }
    const patch = {
      name: name.trim(),
      host: host.trim(),
      port,
      username: defaultAccount.username.trim(),
      authType: defaultAccount.authType,
      accounts: accounts.map(({ id, alias, username, authType }) => ({
        id,
        alias: alias?.trim() || undefined,
        username: username.trim(),
        authType
      })),
      defaultAccountId: defaultAccount.id,
      groupId: gid,
      connectTimeout: Number.isFinite(timeout) ? timeout : 20000,
      keepaliveInterval: Number.isFinite(keepalive) ? keepalive : 5000,
      initCommand: initCommand.trim(),
      initDir: initDir.trim(),
      deviceType,
      perfDisabled,
      strictKex,
      jumpHostIds: [...new Set(jumps.filter((j): j is string => !!j && j !== editing?.id))]
    }
    try {
      if (editing) {
        if (!(await update(editing.id, patch, secrets))) throw new Error(t('conn.saveMissing'))
      } else {
        await create(patch, secrets)
      }
      onDismiss()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogShell
      open
      onOpenChange={(o) => {
        if (o || busy || testing || accountBusy) return
        if (accountDraft) setAccountDraft(null)
        else onDismiss()
      }}
      dismissable={!busy && !testing && !accountBusy}
      title={
        accountDraft
          ? t(accountDraft.isNew ? 'conn.accounts.add' : 'conn.accounts.edit')
          : editing
            ? t('conn.editConnection')
            : t('conn.newConnection')
      }
      width={720}
      preventAutoFocus
      contentClassName="flex h-[min(440px,calc(100dvh-10rem))] flex-none flex-col overflow-hidden p-0 sm:flex-row"
      footerAside={
        !accountDraft && (
          <span className="text-minor text-muted">
            {t('conn.accounts.count', { count: accounts.length })}
          </span>
        )
      }
      footer={
        accountDraft ? (
          <>
            <Button
              variant="ghost"
              title={t('conn.accounts.cancelEdit')}
              disabled={accountBusy}
              onClick={() => setAccountDraft(null)}
            />
            <Button
              title={t(accountDraft.isNew ? 'conn.accounts.add' : 'conn.accounts.apply')}
              disabled={accountBusy || !accountDraft.value.username.trim()}
              onClick={applyAccount}
            />
          </>
        ) : (
          <>
            <Button
              variant="ghost"
              title={t('common.cancel')}
              disabled={busy || testing}
              onClick={onDismiss}
            />
            <Button
              title={
                !editing && tab === 'basic'
                  ? t('conn.accounts.configure')
                  : editing
                    ? t('common.save')
                    : t('common.create')
              }
              disabled={!canSave}
              onClick={() => {
                if (!editing && tab === 'basic') {
                  setTab('accounts')
                  editAccount(defaultAccount)
                } else void persist()
              }}
            />
          </>
        )
      }
    >
      {/* 左侧标签栏 + 右侧内容区（各自独立滚动） */}
      <nav
        aria-label={t('conn.accounts.sections')}
        className={cn(
          'flex shrink-0 flex-wrap gap-0.5 border-b border-line bg-sidebar p-2 sm:w-32 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0',
          accountDraft && 'hidden sm:flex'
        )}
      >
        {TAB_ITEMS.map(({ id, key, icon: Icon }) => (
          <button
            key={id}
            disabled={busy || !!accountDraft}
            aria-pressed={tab === id}
            type="button"
            className={cn(
              'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-[7px] text-left text-body transition-colors duration-150 outline-none disabled:cursor-not-allowed disabled:opacity-50 focus-visible:ring-[1.5px] focus-visible:ring-at-accent/70',
              tab === id
                ? 'bg-raised font-medium text-fg'
                : 'text-muted hover:bg-hover/55 hover:text-fg'
            )}
            onClick={() => setTab(id)}
          >
            <Icon
              size={12.5}
              strokeWidth={2}
              className={cn('shrink-0', tab === id && 'text-at-accent')}
            />
            <span className="min-w-0 whitespace-normal break-words">{t(key)}</span>
          </button>
        ))}
      </nav>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col p-3.5">
        {error && (
          <p
            role="alert"
            className="mb-3 max-h-24 shrink-0 overflow-y-auto whitespace-pre-wrap break-words text-body text-danger select-text"
          >
            {error}
          </p>
        )}
        {!hydrated && (
          <div className="mb-3">
            {error ? (
              <Button
                variant="ghost"
                title={t('common.retry')}
                onClick={() => setSecretRetry((n) => n + 1)}
              />
            ) : (
              <p role="status" className="text-minor text-muted">
                {t('conn.accounts.loading')}
              </p>
            )}
          </div>
        )}
        <div hidden={tab !== 'checks'} className="min-h-0 flex-1">
          <ConnectionChecks
            target={testTarget}
            accounts={accounts}
            disabled={busy || !hydrated}
            onBusy={setTesting}
          />
        </div>
        {tab === 'accounts' &&
          (accountDraft ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <HostAccountEditor
                key={accountDraft.value.id}
                value={accountDraft.value}
                onChange={(value) => setAccountDraft({ ...accountDraft, value })}
                isDefault={accountDraft.isDefault}
                currentDefault={accountDraft.value.id === defaultAccountId}
                onDefault={(isDefault) => setAccountDraft({ ...accountDraft, isDefault })}
                onBusy={setAccountBusy}
              />
            </div>
          ) : (
            <HostAccounts
              focusId={accountFocusId}
              accounts={accounts}
              defaultId={defaultAccountId}
              disabled={busy || testing || !hydrated}
              onAdd={addAccount}
              onEdit={editAccount}
              onDefault={setDefaultAccountId}
              onRemove={removeAccount}
            />
          ))}
        <fieldset
          disabled={busy || testing || !hydrated}
          hidden={tab === 'accounts' || tab === 'checks'}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto"
        >
          {tab === 'basic' && (
            <div className="flex flex-col gap-2.5">
              <ATField title={t('conn.form.deviceType')}>
                <Select
                  value={deviceType ?? 'none'}
                  onValueChange={(value) =>
                    setDeviceType(value === 'none' ? undefined : (value as DeviceType))
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('conn.form.deviceUnspecified')}</SelectItem>
                    {Object.entries(DEVICE_TYPES).map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ATField>
              {networkDevice && (
                <p className="text-minor text-muted">{t('conn.form.networkHint')}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <ATField title={t('conn.form.group')} className="flex-1">
                  {/* 触发器/列表项带分组色点（与侧栏一致的颜色锚点） */}
                  <Select value={groupId} onValueChange={setGroupId}>
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        <span className="flex items-center gap-1.5">
                          {groups.find((g) => g.id === groupId) && (
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{
                                backgroundColor: groups.find((g) => g.id === groupId)?.colorHex
                              }}
                            />
                          )}
                          {groups.find((g) => g.id === groupId)?.name ?? t('conn.form.noGroup')}
                        </span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('conn.form.noGroup')}</SelectItem>
                      {flattenGroups(groups).map(({ group, depth }) => (
                        <SelectItem key={group.id} value={group.id}>
                          <span
                            className="flex items-center gap-1.5"
                            style={{ paddingLeft: depth * 16 }}
                          >
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: group.colorHex }}
                            />
                            {group.name}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </ATField>
                <ATField title={t('conn.form.name')} required className="flex-1">
                  <ATTextField
                    value={name}
                    onChange={setName}
                    placeholder={t('conn.form.namePlaceholder')}
                  />
                </ATField>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_64px] gap-2">
                <ATField title={t('conn.form.host')} required className="min-w-0 flex-1">
                  <ATTextField
                    value={host}
                    onChange={setHost}
                    placeholder={t('conn.form.hostPlaceholder')}
                  />
                </ATField>
                <ATField title={t('conn.form.port')} required className="w-16 shrink-0">
                  <ATNumberField value={port} onChange={setPort} />
                </ATField>
              </div>

              <section
                className="mt-1 flex flex-col gap-2 border-t border-line pt-3"
                aria-label={t('conn.accounts.title')}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-body font-medium text-fg">{t('conn.accounts.title')}</h3>
                  <Button
                    variant="ghost"
                    title={t('conn.accounts.manage')}
                    onClick={() => setTab('accounts')}
                  />
                </div>
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label={t('conn.accounts.title')}
                >
                  {accounts.map((account) => {
                    const selected = account.id === defaultAccount.id
                    return (
                      <ChoiceChip
                        key={account.id}
                        shape="pill"
                        selected={selected}
                        icon={selected ? Check : undefined}
                        iconSize={12}
                        disabled={busy || testing || !hydrated}
                        className={cn(
                          'max-w-full',
                          selected && 'border-at-accent/60 bg-at-accent/10'
                        )}
                        onClick={() => setDefaultAccountId(account.id)}
                      >
                        <span className="min-w-0 truncate">
                          {accountDisplayName(account)}
                          {account.alias?.trim() && (
                            <span className="ml-1.5 text-minor font-normal text-muted">
                              {account.username}
                            </span>
                          )}
                        </span>
                      </ChoiceChip>
                    )
                  })}
                </div>
                <p className="text-minor text-muted">{t('conn.accounts.summaryHint')}</p>
              </section>
            </div>
          )}

          {tab === 'conn' && (
            <div className="flex flex-col gap-2.5">
              <div className="flex gap-2">
                <ATField title={t('conn.form.connectTimeout')} className="flex-1">
                  <ATNumberField value={timeout} onChange={setTimeoutMs} />
                </ATField>
                <ATField title={t('conn.form.keepalive')} className="flex-1">
                  <ATNumberField value={keepalive} onChange={setKeepalive} />
                </ATField>
              </div>
              <p className="text-caption leading-relaxed text-muted">
                {t('conn.form.keepaliveHint')}
              </p>

              <JumpChainEditor value={jumps} onChange={setJumps} selfId={editing?.id ?? null} />
              <div className="flex items-center justify-between text-body text-fg">
                <span>{t('conn.form.strictKex')}</span>
                <Switch label={t('conn.form.strictKex')} on={strictKex} onChange={setStrictKex} />
              </div>
              <p className="text-caption leading-relaxed text-muted">
                {t('conn.form.strictKexHint')}
              </p>

              <ATField title={t('conn.form.initDir')}>
                <ATTextField
                  disabled={networkDevice}
                  value={initDir}
                  onChange={setInitDir}
                  placeholder={t('conn.form.initDirPh')}
                />
              </ATField>
              <ATField title={t('conn.form.initCommand')}>
                <ATTextArea
                  disabled={networkDevice}
                  value={initCommand}
                  onChange={setInitCommand}
                  minHeight={60}
                  placeholder={t('conn.form.initCommandPh')}
                />
              </ATField>
            </div>
          )}

          {tab === 'other' && (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between pt-1">
                <div className="flex flex-col gap-0.5">
                  <span className="text-body text-fg">{t('conn.form.disableMonitor')}</span>
                  <span className="text-caption leading-relaxed text-muted">
                    {t('conn.form.disableMonitorHint')}
                  </span>
                </div>
                <Switch
                  label={t('conn.form.disableMonitor')}
                  disabled={networkDevice}
                  on={networkDevice || perfDisabled}
                  onChange={setPerfDisabled}
                />
              </div>
            </div>
          )}
        </fieldset>
      </div>
    </DialogShell>
  )
}

/** 跳板链编辑器：多行下拉（行序即链序，最外层在前）；manual 主机显示但禁选 */
function JumpChainEditor({
  value,
  onChange,
  selfId
}: {
  value: (string | null)[]
  onChange: (next: (string | null)[]) => void
  selfId: string | null
}): React.JSX.Element {
  const { t } = useTranslation()
  const connections = useConnectionsStore((s) => s.connections)
  const usable = connections.filter((c) => c.id !== selfId)

  const setRow = (i: number, id: string): void => {
    onChange(value.map((v, idx) => (idx === i ? id : v)))
  }
  const removeRow = (i: number): void => {
    onChange(value.filter((_, idx) => idx !== i))
  }

  return (
    <ATField title={t('conn.form.jumpChain')}>
      <div className="flex flex-col gap-1.5">
        {value.length === 0 && (
          <p className="text-caption leading-relaxed text-muted">{t('conn.form.jumpEmpty')}</p>
        )}
        {value.map((id, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <Select value={id ?? undefined} onValueChange={(v) => setRow(i, v)}>
              <SelectTrigger className="flex-1">
                <SelectValue placeholder={t('conn.form.jumpPick')} />
              </SelectTrigger>
              <SelectContent>
                {usable
                  // 已被其它行选中的不再重复出现（本行自身保留，便于换选）
                  .filter((c) => c.id === id || !value.includes(c.id))
                  .map((c) => (
                    <SelectItem
                      key={c.id}
                      value={c.id}
                      disabled={c.authType === 'manual'}
                      className={c.authType === 'manual' ? 'text-muted/70' : ''}
                    >
                      <span className="flex items-center justify-between gap-3">
                        <span className="truncate">
                          {c.name}（{c.host}:{c.port}）
                        </span>
                        {c.authType === 'manual' && (
                          <span className="shrink-0 text-caption text-muted">
                            {t('conn.form.jumpManualHint')}
                          </span>
                        )}
                      </span>
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <IconButton
              icon={X}
              size={11}
              frame={26}
              aria-label={t('common.delete')}
              onClick={() => removeRow(i)}
            />
          </div>
        ))}
        <div>
          <Button
            variant="ghost"
            title={t('conn.form.addJump')}
            disabled={usable.length === 0}
            onClick={() => onChange([...value, null])}
          />
        </div>
        {value.length > 0 && (
          <p className="text-caption leading-relaxed text-muted">{t('conn.form.jumpChainHint')}</p>
        )}
      </div>
    </ATField>
  )
}
