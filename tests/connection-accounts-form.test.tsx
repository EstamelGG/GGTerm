// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConnectionForm } from '../src/renderer/src/components/connection/ConnectionForm'
import { useConnectionsStore } from '../src/renderer/src/stores/connections'
import type { HostConnection } from '../src/shared/types'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const original = useConnectionsStore.getState()
const create = vi.fn()
const update = vi.fn()
const load = vi.fn()
const testNetwork = vi.fn()
const testAccounts = vi.fn()
const host = {
  id: 'host',
  name: 'Host',
  host: 'example.test',
  port: 22,
  username: 'root',
  authType: 'password',
  connectTimeout: 1000,
  keepaliveInterval: 5000
} as HostConnection
beforeEach(() => {
  vi.resetAllMocks()
  useConnectionsStore.setState({ connections: [], groups: [], create, update })
  Object.defineProperty(window, 'aterm', {
    configurable: true,
    value: { secrets: { load }, ssh: { testNetwork, testAccounts } }
  })
})
afterEach(() => {
  cleanup()
  useConnectionsStore.setState(original)
})
const edit = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } })
}
const button = (label: string): HTMLButtonElement => screen.getByRole('button', { name: label })
const checks = (): void => fireEvent.click(button('conn.checks.tab'))
const accountsTab = (): void => fireEvent.click(button('conn.accounts.tab'))
const editRow = (id: string): void => {
  const row = document.querySelector(`[data-account-id="${id}"]`) as HTMLElement
  fireEvent.click(within(row).getByRole('button', { name: 'common.edit' }))
}

it('saves multiple accounts with the selected default and never puts passwords in metadata', async () => {
  const dismiss = vi.fn()
  create.mockResolvedValue(host)
  render(<ConnectionForm payload={{ kind: 'create', groupId: null }} onDismiss={dismiss} />)
  edit('conn.form.name', 'Host')
  edit('conn.form.host', 'example.test')
  fireEvent.click(button('conn.accounts.configure'))
  edit('conn.accounts.alias', '管理员')
  edit('conn.form.loginPassword', 'first secret')
  fireEvent.click(button('conn.accounts.apply'))
  fireEvent.click(button('conn.accounts.add'))
  expect(screen.queryByRole('button', { name: 'common.create' })).toBeNull()
  expect(button('conn.accounts.add').disabled).toBe(true)
  edit('conn.form.username', 'deploy')
  edit('conn.form.loginPassword', 'second secret')
  fireEvent.click(screen.getByRole('switch', { name: 'conn.accounts.useDefault' }))
  fireEvent.click(button('conn.accounts.add'))
  fireEvent.click(button('common.create'))
  await waitFor(() => expect(dismiss).toHaveBeenCalledOnce())
  const [metadata, secrets] = create.mock.calls[0]
  expect(metadata.username).toBe('deploy')
  expect(metadata.accounts[0].alias).toBe('管理员')
  expect(metadata.accounts.map((account: { username: string }) => account.username)).toEqual([
    'root',
    'deploy'
  ])
  expect(JSON.stringify(metadata)).not.toContain('secret')
  expect(secrets.password).toBe('second secret')
  expect(secrets.accounts.default.password).toBe('first secret')
})

it('hydrates a legacy password and discards new and edited account drafts on cancel', async () => {
  load.mockResolvedValue({ password: 'legacy', privateKey: '', passphrase: '' })
  update.mockResolvedValue(host)
  render(<ConnectionForm payload={{ kind: 'edit', conn: host }} onDismiss={vi.fn()} />)
  await waitFor(() => expect(button('common.save').disabled).toBe(false))
  accountsTab()
  editRow('default')
  await waitFor(() =>
    expect((screen.getByLabelText('conn.form.loginPassword') as HTMLInputElement).value).toBe(
      'legacy'
    )
  )
  edit('conn.form.loginPassword', 'discard me')
  fireEvent.click(button('conn.accounts.cancelEdit'))
  editRow('default')
  expect((screen.getByLabelText('conn.form.loginPassword') as HTMLInputElement).value).toBe(
    'legacy'
  )
  fireEvent.click(button('conn.accounts.cancelEdit'))
  fireEvent.click(button('conn.accounts.add'))
  edit('conn.form.username', 'temporary')
  fireEvent.click(screen.getByRole('switch', { name: 'conn.accounts.useDefault' }))
  fireEvent.click(button('conn.accounts.cancelEdit'))
  expect(document.querySelectorAll('[data-account-id]')).toHaveLength(1)
  fireEvent.click(button('common.save'))
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
  expect(update.mock.calls[0][1].defaultAccountId).toBe('default')
  expect(update.mock.calls[0][2].password).toBe('legacy')
})

it('checks the network without a name or password and invalidates results when the host changes', async () => {
  testNetwork.mockResolvedValue({ ok: true, durationMs: 2 })
  render(<ConnectionForm payload={{ kind: 'create', groupId: null }} onDismiss={vi.fn()} />)
  edit('conn.form.host', 'example.test')
  checks()
  fireEvent.click(button('conn.checks.checkNetwork'))
  await screen.findByText(/conn.checks.reachable/)
  expect(testNetwork.mock.calls[0][0]).not.toHaveProperty('password')
  fireEvent.click(button('conn.tabBasic'))
  edit('conn.form.host', 'changed.test')
  checks()
  expect(screen.queryByText(/conn.checks.reachable/)).toBeNull()
})

it('displays per-account results and blocks edits during a batch', async () => {
  let finish!: (value: unknown) => void
  testAccounts.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  render(<ConnectionForm payload={{ kind: 'create', groupId: null }} onDismiss={vi.fn()} />)
  edit('conn.form.host', 'example.test')
  checks()
  fireEvent.click(button('conn.checks.checkAccounts'))
  expect(button('conn.checks.checkNetwork').disabled).toBe(true)
  expect(button('common.create').disabled).toBe(true)
  finish({
    network: { ok: true, durationMs: 1 },
    accounts: [
      {
        accountId: 'default',
        status: 'failed',
        reason: 'authentication',
        error: 'Rejected credentials'
      }
    ]
  })
  await screen.findByText('conn.checks.authentication')
  fireEvent.click(screen.getByText('conn.checks.errorDetails'))
  expect(screen.getByText('Rejected credentials')).toBeTruthy()
  expect(button('conn.checks.checkAccounts').disabled).toBe(false)
})

it('keeps saved credentials safe when hydration fails and allows retry', async () => {
  load
    .mockRejectedValueOnce(new Error('Keychain locked'))
    .mockResolvedValueOnce({ password: 'restored', privateKey: '', passphrase: '' })
  render(<ConnectionForm payload={{ kind: 'edit', conn: host }} onDismiss={vi.fn()} />)
  await screen.findByText('Keychain locked')
  expect(button('common.save').disabled).toBe(true)
  fireEvent.click(button('common.retry'))
  await waitFor(() => expect(button('common.save').disabled).toBe(false))
  accountsTab()
  editRow('default')
  expect((screen.getByLabelText('conn.form.loginPassword') as HTMLInputElement).value).toBe(
    'restored'
  )
})

it('keeps the basic page free of account fields and filters a long account list', async () => {
  const accounts = Array.from({ length: 50 }, (_, index) => ({
    id: `account-${index}`,
    alias: index === 49 ? '管理员' : undefined,
    username: `user-${index}`,
    authType: 'password' as const
  }))
  load.mockResolvedValue({ password: '', privateKey: '', passphrase: '', accounts: {} })
  render(
    <ConnectionForm
      payload={{ kind: 'edit', conn: { ...host, accounts, defaultAccountId: accounts[0].id } }}
      onDismiss={vi.fn()}
    />
  )
  await waitFor(() => expect(button('common.save').disabled).toBe(false))
  expect(screen.queryByLabelText('conn.form.loginPassword')).toBeNull()
  fireEvent.click(button('conn.accounts.manage'))
  expect(document.querySelectorAll('[data-account-id]')).toHaveLength(50)
  expect(button('conn.accounts.add').disabled).toBe(true)
  edit('conn.accounts.search', '管理员')
  expect(document.querySelectorAll('[data-account-id]')).toHaveLength(1)
  edit('conn.accounts.search', 'no-match')
  expect(screen.getByText('conn.accounts.noMatch')).toBeTruthy()
})

it('confirms default-account deletion and saves the surviving account and secret', async () => {
  const accounts = [
    { id: 'primary', username: 'root', authType: 'password' as const },
    { id: 'backup', username: 'deploy', authType: 'password' as const }
  ]
  load.mockResolvedValue({
    password: 'root-secret',
    privateKey: '',
    passphrase: '',
    accounts: {
      primary: { password: 'root-secret', privateKey: '', passphrase: '' },
      backup: { password: 'deploy-secret', privateKey: '', passphrase: '' }
    }
  })
  update.mockResolvedValue(host)
  render(
    <ConnectionForm
      payload={{ kind: 'edit', conn: { ...host, accounts, defaultAccountId: 'primary' } }}
      onDismiss={vi.fn()}
    />
  )
  await waitFor(() => expect(button('common.save').disabled).toBe(false))
  accountsTab()
  const row = document.querySelector('[data-account-id="primary"]') as HTMLElement
  fireEvent.keyDown(within(row).getByRole('button', { name: 'conn.accounts.actions' }), {
    key: 'Enter'
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'conn.accounts.remove' }))
  expect(document.querySelectorAll('[data-account-id]')).toHaveLength(2)
  expect(screen.getByText('conn.accounts.defaultReplacement')).toBeTruthy()
  fireEvent.click(button('conn.accounts.confirmRemove'))
  expect(document.querySelectorAll('[data-account-id]')).toHaveLength(1)
  fireEvent.click(button('common.save'))
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
  expect(update.mock.calls[0][1].defaultAccountId).toBe('backup')
  expect(update.mock.calls[0][2].password).toBe('deploy-secret')
  expect(update.mock.calls[0][2].accounts).not.toHaveProperty('primary')
})

it('shows saved accounts as selectable buttons on the basic page', async () => {
  const accounts = [
    { id: 'primary', username: 'root', authType: 'password' as const },
    { id: 'backup', alias: '部署', username: 'deploy', authType: 'password' as const }
  ]
  load.mockResolvedValue({ password: '', privateKey: '', passphrase: '', accounts: {} })
  update.mockResolvedValue(host)
  render(
    <ConnectionForm
      payload={{ kind: 'edit', conn: { ...host, accounts, defaultAccountId: 'primary' } }}
      onDismiss={vi.fn()}
    />
  )
  await waitFor(() => expect(button('common.save').disabled).toBe(false))
  const choices = within(screen.getByRole('group', { name: 'conn.accounts.title' }))
  const primary = choices.getByRole('button', { name: 'root' })
  const backup = choices.getByRole('button', { name: /部署/ })
  expect(primary.getAttribute('aria-pressed')).toBe('true')
  expect(backup.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(backup)
  expect(primary.getAttribute('aria-pressed')).toBe('false')
  expect(backup.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(button('common.save'))
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
  expect(update.mock.calls[0][1].defaultAccountId).toBe('backup')
})
