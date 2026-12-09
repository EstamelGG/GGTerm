import { randomUUID } from 'node:crypto'
import type { AccountSecrets, ConnectionSecrets, HostConnection, ServerNote } from '../shared/types'
import { emptyAccountSecrets } from '../shared/hostAccounts'
import * as records from './data/connections'
import * as secrets from './data/secrets'
import { perfForget, perfInvalidate } from './ssh/perfHub'
import { removeLink } from './ssh/link'
import { stopResourceSftp } from './ssh/resourceLink'
import { closeAgentConnection, listAgentConnections } from './ai/agentLinks'
import { portForwards } from './portForward'
import { connectionRegistry } from './ssh/connectionRegistry'

export {
  listConnections,
  listGroups,
  createGroup,
  updateGroup,
  deleteGroup
} from './data/connections'

const deleting = new Set<string>()
function assertWritable(id: string): void {
  if (deleting.has(id)) throw new Error('Connection deletion is in progress')
}

/** Persist credentials before publishing a record change; compensate if the record write fails. */
function withSecrets<T>(
  id: string,
  credentials: Partial<ConnectionSecrets> | undefined,
  write: () => T
): T {
  if (!credentials) return write()
  const previous = secrets.loadSecrets(id)
  try {
    secrets.saveSecrets(id, credentials)
    return write()
  } catch (error) {
    try {
      secrets.saveSecrets(id, { ...previous, accounts: previous.accounts ?? {} })
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Connection save failed and credentials could not be restored'
      )
    }
    throw error
  }
}

function prepareAccounts(
  id: string,
  patch: Partial<HostConnection>,
  credentials?: Partial<ConnectionSecrets>,
  previous?: HostConnection
): { patch: Partial<HostConnection>; credentials?: Partial<ConnectionSecrets> } {
  const accounts = patch.accounts ?? previous?.accounts
  if (!accounts) return { patch, credentials }
  if (!accounts.length || accounts.length > 50) throw new Error('A host must have 1 to 50 accounts')
  const seen = new Set<string>()
  const clean = accounts.map((account) => {
    if (
      !account.id ||
      seen.has(account.id) ||
      !account.username?.trim() ||
      !['password', 'privateKey', 'manual'].includes(account.authType)
    )
      throw new Error('Invalid or duplicate host account')
    seen.add(account.id)
    if (
      account.alias !== undefined &&
      (typeof account.alias !== 'string' || account.alias.trim().length > 80)
    )
      throw new Error('Account alias must be at most 80 characters')
    return {
      id: account.id,
      alias: account.alias?.trim() || undefined,
      username: account.username.trim(),
      authType: account.authType
    }
  })
  const defaultAccountId = patch.defaultAccountId ?? previous?.defaultAccountId ?? clean[0].id
  const selected = clean.find((account) => account.id === defaultAccountId)
  if (!selected) throw new Error('Default account not found')
  // Legacy callers edit the active account through the original host fields.
  if (!patch.accounts && !patch.defaultAccountId) {
    if (patch.username !== undefined) selected.username = patch.username.trim()
    if (patch.authType !== undefined) selected.authType = patch.authType
  }
  if (!selected.username || !['password', 'privateKey', 'manual'].includes(selected.authType))
    throw new Error('Invalid default account')
  const stored = secrets.loadSecrets(id)
  const byId: Record<string, AccountSecrets> = Object.fromEntries(
    clean.map((account) => {
      const legacy = account.id === (previous?.defaultAccountId ?? clean[0].id) ? stored : undefined
      const source = credentials?.accounts?.[account.id] ?? stored.accounts?.[account.id] ?? legacy
      return [
        account.id,
        {
          password: source?.password ?? '',
          privateKey: source?.privateKey ?? '',
          passphrase: source?.passphrase ?? ''
        }
      ]
    })
  )
  if (credentials && !credentials.accounts) {
    for (const key of ['password', 'privateKey', 'passphrase'] as const) {
      if (credentials[key] !== undefined) byId[defaultAccountId][key] = credentials[key]
    }
  }
  for (const account of clean) {
    const value = byId[account.id]
    byId[account.id] =
      account.authType === 'manual'
        ? emptyAccountSecrets()
        : {
            password: value.password,
            privateKey: value.privateKey,
            passphrase: value.passphrase
          }
  }
  return {
    patch: {
      ...patch,
      accounts: clean,
      defaultAccountId,
      username: selected.username,
      authType: selected.authType
    },
    credentials: { ...byId[defaultAccountId], accounts: byId }
  }
}

export function createConnection(
  input: Parameters<typeof records.createConnection>[0],
  credentials?: Partial<ConnectionSecrets>
): HostConnection {
  const id = input.id ?? randomUUID()
  assertWritable(id)
  if (records.listConnections().some((connection) => connection.id === id))
    throw new Error('Connection already exists')
  const prepared = prepareAccounts(id, input, credentials)
  return withSecrets(id, prepared.credentials, () =>
    records.createConnection({ ...input, ...prepared.patch, id })
  )
}

export function updateConnection(
  id: string,
  patch: Partial<HostConnection>,
  credentials?: Partial<ConnectionSecrets>
): HostConnection | null {
  assertWritable(id)
  const previous = records.listConnections().find((connection) => connection.id === id)
  if (!previous) return null
  const prepared = prepareAccounts(id, patch, credentials, previous)
  const next = withSecrets(id, prepared.credentials, () =>
    Object.keys(prepared.patch).length ? records.updateConnection(id, prepared.patch) : previous
  )
  perfInvalidate(id)
  return next
}

export function saveConnectionSecrets(id: string, credentials: Partial<ConnectionSecrets>): void {
  if (!updateConnection(id, {}, credentials)) throw new Error(`Connection not found: ${id}`)
}

export function clearConnectionSecrets(id: string): void {
  const host = records.listConnections().find((connection) => connection.id === id)
  if (!host) throw new Error(`Connection not found: ${id}`)
  saveConnectionSecrets(id, {
    ...emptyAccountSecrets(),
    accounts: Object.fromEntries(
      (host.accounts ?? []).map((account) => [account.id, emptyAccountSecrets()])
    )
  })
}

export function setNote(id: string, note: ServerNote): HostConnection | null {
  assertWritable(id)
  return records.setNote(id, note)
}

/** Closing transports is irreversible; a cleanup failure leaves the record available for retry. */
export async function deleteConnection(id: string): Promise<boolean> {
  assertWritable(id)
  if (!records.listConnections().some((connection) => connection.id === id)) return false
  const unblock = connectionRegistry.blockHost(id)
  deleting.add(id)
  try {
    await portForwards.detachHost(id)
    stopResourceSftp(id)
    removeLink(id)
    for (const connection of listAgentConnections()) {
      if (connection.hostId === id) closeAgentConnection(id, connection.connectionId)
    }
    const deleted = withSecrets(
      id,
      { password: '', privateKey: '', passphrase: '', accounts: {} },
      () => records.deleteConnection(id)
    )
    if (deleted) {
      perfForget(id)
      connectionRegistry.forgetHost(id)
    }
    return deleted
  } finally {
    deleting.delete(id)
    unblock()
  }
}
