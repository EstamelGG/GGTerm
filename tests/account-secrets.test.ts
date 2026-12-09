import { beforeEach, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ data: {} as Record<string, string[]> }))
vi.mock('electron-store', () => ({
  default: class {
    get(): Record<string, string[]> {
      return structuredClone(state.data)
    }
    set(_key: string, value: Record<string, string[]>): void {
      state.data = structuredClone(value)
    }
  }
}))
vi.mock('../src/main/data/secretCodec', () => ({
  seal: (value: string) => (value ? `enc:${Buffer.from(value).toString('base64')}` : ''),
  open: (value?: string) => (value ? Buffer.from(value.slice(4), 'base64').toString() : '')
}))
import { loadSecrets, saveSecrets } from '../src/main/data/secrets'
beforeEach(() => {
  state.data = {}
})

it('round-trips every account through encryption and preserves them on a legacy partial write', () => {
  const accounts = {
    first: { password: 'first-password', privateKey: '', passphrase: '' },
    second: { password: '', privateKey: 'key-material', passphrase: 'key-password' }
  }
  saveSecrets('host', { password: 'first-password', accounts })
  expect(state.data.host[3].startsWith('enc:')).toBe(true)
  expect(JSON.stringify(state.data)).not.toContain('first-password')
  expect(JSON.stringify(state.data)).not.toContain('key-material')
  saveSecrets('host', { passphrase: 'changed' })
  expect(loadSecrets('host').accounts).toEqual(accounts)
  saveSecrets('host', { password: '', privateKey: '', passphrase: '', accounts: {} })
  expect(state.data.host).toBeUndefined()
})

it('reads legacy three-slot credentials without a destructive migration', () => {
  state.data.host = [`enc:${Buffer.from('legacy').toString('base64')}`, '', '']
  expect(loadSecrets('host')).toEqual({
    password: 'legacy',
    privateKey: '',
    passphrase: '',
    accounts: {}
  })
  expect(state.data.host).toHaveLength(3)
})

it('does not turn unreadable account credentials into an empty editable list', () => {
  state.data.host = ['', '', '', 'enc:']
  expect(() => loadSecrets('host')).toThrow('Unable to decrypt saved account credentials')
  expect(state.data.host[3]).toBe('enc:')
})
