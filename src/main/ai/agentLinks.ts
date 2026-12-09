import { AsyncLocalStorage } from 'node:async_hooks'
import { BrowserWindow } from 'electron'
import { HostLink, getLink, removeLink } from '../ssh/link'
import type { HostConnection, HostStateEvent, SshConnectionSession } from '../../shared/types'
import { executions } from './exec'
import { selectHostAccount } from '../../shared/hostAccounts'

export const agentConnectionContext = new AsyncLocalStorage<string>()
const links = new Map<string, { sessionId: string; accountId: string; link: HostLink }>()
const keyOf = (hostId: string): string => {
  const owner = agentConnectionContext.getStore()
  if (!owner) throw new Error('Agent connection requires an AI session')
  return JSON.stringify([owner, hostId])
}

export function getAgentLink(hostId: string): HostLink | undefined {
  return links.get(keyOf(hostId))?.link
}

/** UI resource viewers may borrow a transport without changing Agent ownership. */
export function findAgentResourceLink(hostId: string): HostLink | undefined {
  const candidates = [...links.values()].filter((entry) => entry.link.hostId === hostId)
  return candidates.find((entry) => entry.link.activeClient)?.link ?? candidates[0]?.link
}

/** Transfer controls must target the owning connection, including other AI sessions. */
export function findTransferSession(
  hostId: string,
  transferId: string
): HostLink['sftp'] | undefined {
  const user = getLink(hostId)?.sftp
  if (user?.hasTransfer(transferId)) return user
  for (const { link } of links.values()) {
    if (link.hostId === hostId && link.sftp.hasTransfer(transferId)) return link.sftp
  }
  return undefined
}

export function getOrCreateAgentLink(conn: HostConnection, accountId?: string): HostLink {
  const key = keyOf(conn.id)
  const existing = links.get(key)
  const account = selectHostAccount(conn, accountId ?? existing?.accountId)
  const selected = { ...conn, username: account.username, authType: account.authType }
  if (existing) {
    if (account.id !== existing.accountId)
      throw new Error(
        'This conversation already has a connection using another account. Finish or stop its running work, then disconnect and connect with the requested accountId. Other conversations are unaffected.'
      )
    const previous = existing.link.connection
    if (
      previous &&
      (previous.username !== account.username || previous.authType !== account.authType)
    )
      throw new Error(
        'The selected account was changed. Disconnect and reconnect before continuing; no fallback account was used.'
      )
    existing.link.update(selected)
    return existing.link
  }
  const sessionId = agentConnectionContext.getStore()!
  const sendState = (state: HostStateEvent): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed())
        window.webContents.send('agent:host:state', {
          ...state,
          connectionId: link.connectionId,
          sessionId,
          owner: 'agent'
        })
    }
  }
  // A separate HostLink creates its own Client, jump clients and SFTP channel.
  // Connection/tree state remains isolated; transfers share the global task list.
  const noop = (): void => {}
  const link = new HostLink(
    conn.id,
    selected,
    {
      onHostState: sendState,
      onShellState: noop,
      onShellData: noop,
      onShellAnnounce: noop,
      onSftpState: noop,
      onSftpTransfer: (payload) => {
        for (const window of BrowserWindow.getAllWindows()) {
          if (!window.isDestroyed()) window.webContents.send('sftp:transfer', payload)
        }
      },
      onSftpMeasure: noop
    },
    { probeOs: false, sessionId, accountId: account.id }
  )
  links.set(key, { sessionId, accountId: account.id, link })
  return link
}

/** 主机上属于某会话的运行中执行数（与 listAgentConnections 口径一致） */
function runningExecutionsOf(sessionId: string, hostId: string): number {
  return executions
    .list(sessionId)
    .filter(
      (task) =>
        task.hostId === hostId &&
        (task.status === 'starting' || task.status === 'running') &&
        !task.terminationRequested
    ).length
}

export function listAgentConnections(): SshConnectionSession[] {
  return [...links.values()].map(({ sessionId, link }) => ({
    connectionId: link.connectionId,
    account: link.loginAccount,
    hostId: link.hostId,
    owner: 'agent',
    sessionId,
    shellCount: runningExecutionsOf(sessionId, link.hostId),
    phase: link.phase,
    since: link.phaseSince,
    jumpIds: link.effectiveJumpIds,
    attempt: link.attempt,
    reason: link.offlineReason
  }))
}

export function closeAgentConnection(hostId: string, connectionId: string): void {
  for (const [key, entry] of links) {
    if (entry.link.hostId !== hostId || entry.link.connectionId !== connectionId) continue
    links.delete(key)
    try {
      executions.closeHost(hostId, entry.sessionId)
    } finally {
      entry.link.shutdown()
    }
  }
}

export function disconnectAgentLink(hostId: string): void {
  const link = getAgentLink(hostId)
  if (link) closeAgentConnection(hostId, link.connectionId)
}

/** 对话关闭时回收其全部链路：空闲即关；有执行在跑的等该会话执行全部完结后再关 */
export function reclaimAgentSession(sessionId: string): void {
  const pending: { hostId: string; connectionId: string }[] = []
  for (const entry of [...links.values()]) {
    if (entry.sessionId !== sessionId) continue
    if (runningExecutionsOf(sessionId, entry.link.hostId) === 0) {
      closeAgentConnection(entry.link.hostId, entry.link.connectionId)
    } else pending.push({ hostId: entry.link.hostId, connectionId: entry.link.connectionId })
  }
  if (pending.length > 0) {
    executions.onSessionIdle(sessionId, () => {
      // A later reopening of this conversation may already own a replacement transport.
      for (const { hostId, connectionId } of pending) closeAgentConnection(hostId, connectionId)
    })
  }
}

export function closeSelectedConnections(hostId: string, ids: string[]): { userClosed: boolean } {
  for (const id of ids) closeAgentConnection(hostId, id)
  const user = getLink(hostId)
  const userClosed = !!user && ids.includes(user.connectionId)
  if (userClosed) removeLink(hostId)
  return { userClosed }
}
