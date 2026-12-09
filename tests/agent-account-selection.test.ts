import { expect, it, vi } from 'vitest'
import type { HostConnection } from '../src/shared/types'
import { selectHostAccount } from '../src/shared/hostAccounts'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../src/main/ssh/link', () => ({
  getLink: vi.fn(),
  removeLink: vi.fn(),
  HostLink: class {
    connectionId = crypto.randomUUID()
    phase = 'connected'
    shutdown = vi.fn()
    constructor(
      public hostId: string,
      public connection: HostConnection,
      _events: unknown,
      public options: { accountId: string }
    ) {}
    update(connection: HostConnection): void {
      this.connection = connection
    }
    get loginAccount(): import('../src/shared/types').HostAccount {
      return selectHostAccount(this.connection, this.options.accountId)
    }
  }
}))
vi.mock('../src/main/ai/exec', () => ({ executions: { list: () => [], closeHost: vi.fn() } }))
const api = await import('../src/main/ai/agentLinks')
const host = {
  id: 'host',
  username: 'root',
  authType: 'password',
  defaultAccountId: 'root-id',
  accounts: [
    { id: 'root-id', alias: '管理员', username: 'root', authType: 'password' },
    { id: 'deploy-id', alias: '发布', username: 'deploy', authType: 'password' }
  ]
} as HostConnection

it('pins an explicitly selected account for later tools and isolates conversations', () => {
  const selected = api.agentConnectionContext.run('selected', () =>
    api.getOrCreateAgentLink(host, 'deploy-id')
  )
  const normal = api.agentConnectionContext.run('default', () => api.getOrCreateAgentLink(host))
  expect(selected.connection.username).toBe('deploy')
  expect(normal.connection.username).toBe('root')
  api.agentConnectionContext.run('selected', () => {
    expect(api.getOrCreateAgentLink(host)).toBe(selected)
    expect(
      api.getOrCreateAgentLink({ ...host, defaultAccountId: 'deploy-id' }).connection.username
    ).toBe('deploy')
    expect(() => api.getOrCreateAgentLink(host, 'root-id')).toThrow('disconnect')
    expect(() =>
      api.getOrCreateAgentLink({ ...host, accounts: host.accounts!.slice(0, 1) })
    ).toThrow('Account not found')
    api.disconnectAgentLink(host.id)
    expect(api.getOrCreateAgentLink(host, 'root-id').connection.username).toBe('root')
    api.disconnectAgentLink(host.id)
  })
  api.agentConnectionContext.run('default', () => {
    expect(api.getAgentLink(host.id)).toBe(normal)
    api.disconnectAgentLink(host.id)
  })
})

it('rejects unknown ids and changed usernames instead of silently falling back', () => {
  api.agentConnectionContext.run('invalid', () => {
    expect(() => api.getOrCreateAgentLink(host, '管理员')).toThrow('Account not found')
    expect(api.getAgentLink(host.id)).toBeUndefined()
    api.getOrCreateAgentLink(host, 'deploy-id')
    expect(() =>
      api.getOrCreateAgentLink({
        ...host,
        accounts: host.accounts!.map((a) => ({ ...a, username: 'changed' }))
      })
    ).toThrow('selected account was changed')
    api.disconnectAgentLink(host.id)
  })
})
