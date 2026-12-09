import { Client, type ClientChannel } from 'ssh2'
import { Socket } from 'node:net'
import { sshAlgorithms } from './ssh/algorithms'
import type { AuthType, ConnectionSecrets } from '../shared/types'
import { selectAuth } from '../shared/sshAuth'
import { createHostVerifier } from './ssh/hostKeys'
import { listConnections } from './data/connections'
import { loadSecrets } from './data/secrets'
import type {
  AccountTestInput,
  AccountsTestResult,
  NetworkTestInput,
  NetworkTestResult,
  SshTestInput
} from '../shared/connectionTest'
export type { SshTestInput } from '../shared/connectionTest'

/** 单跳拨号：可带上游 sock（经跳板转发的 channel）；成功 resolve 已就绪 Client，失败自动断开并 reject */
function dial(
  host: string,
  port: number,
  username: string,
  connectTimeout: number,
  auth: AuthType,
  secrets: Partial<ConnectionSecrets>,
  sock?: ClientChannel,
  strictKex?: boolean
): Promise<Client> {
  return new Promise((resolve, reject) => {
    const verifier = createHostVerifier(host, port)
    const conn = new Client()
    let settled = false
    const onReady = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(conn)
    }
    const onError = (err: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        conn.destroy()
      } catch {
        /* ignore */
      }
      reject(verifier.error() ?? err)
    }
    const timer = setTimeout(
      () => onError(new Error('SSH connection timed out')),
      timeoutMs(connectTimeout)
    )
    conn.once('ready', onReady).once('error', onError)
    conn.on('error', () => {})
    conn.once('close', () => onError(new Error('SSH connection closed before authentication')))
    try {
      conn.connect({
        algorithms: sshAlgorithms(strictKex),
        host,
        port,
        username,
        readyTimeout: timeoutMs(connectTimeout),
        hostVerifier: verifier.verify,
        ...(sock ? { sock } : {}),
        ...selectAuth(auth, secrets)
      })
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

function forward(
  client: Client,
  host: string,
  port: number,
  timeout: number
): Promise<ClientChannel> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error?: Error, channel?: ClientChannel): void => {
      if (settled) {
        channel?.destroy()
        return
      }
      settled = true
      clearTimeout(timer)
      client.off('close', closed)
      client.off('error', failed)
      if (error || !channel) reject(error ?? new Error('Forwarding failed'))
      else {
        channel.on('error', () => {})
        resolve(channel)
      }
    }
    const closed = (): void => finish(new Error('Jump host connection closed'))
    const failed = (error: Error): void => finish(error)
    const timer = setTimeout(
      () => finish(new Error('Jump forwarding timed out')),
      timeoutMs(timeout)
    )
    client.once('close', closed).once('error', failed)
    try {
      client.forwardOut('127.0.0.1', 0, host, port, (error, channel) =>
        finish(error ?? undefined, channel)
      )
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/**
 * 真实建连测试（对照 SSHConnect.test）：按真实链路（含跳板）逐跳建立，连上 + 认证通过即成功，立即断开。
 * 跳板用各自已存凭据；目标用表单当前值。首次自动记录各跳主机指纹，后续指纹变化时拒绝连接。
 */
export async function sshTest(input: SshTestInput): Promise<void> {
  await withRoute(input, async (sock) => {
    const target = await dial(
      input.host,
      input.port,
      input.username,
      input.connectTimeout,
      input.authType,
      input,
      sock,
      input.strictKex
    )
    target.destroy()
  })
}

async function withRoute<T>(
  input: NetworkTestInput,
  action: (sock?: ClientChannel) => Promise<T>
): Promise<T> {
  if (!input.host?.trim() || !Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
    throw new Error('Invalid host or port')
  if (!Array.isArray(input.jumpHostIds) || input.jumpHostIds.length > 16)
    throw new Error('Invalid jump host chain')
  const hops = (input.jumpHostIds ?? []).map((id) => {
    const hop = listConnections().find((c) => c.id === id)
    if (!hop) throw new Error(`Jump host not found: ${id}`)
    if (hop.authType === 'manual')
      throw new Error(`Jump host "${hop.name}" uses manual auth and cannot be a jump host`)
    return hop
  })
  const opened: Client[] = []
  let sock: ClientChannel | undefined
  try {
    for (let i = 0; i < hops.length; i++) {
      const hop = hops[i]
      const client = await dial(
        hop.host,
        hop.port,
        hop.username,
        input.connectTimeout,
        hop.authType,
        loadSecrets(hop.id),
        sock,
        hop.strictKex
      )
      opened.push(client)
      const next = i + 1 < hops.length ? hops[i + 1] : input
      sock = await forward(client, next.host, next.port, input.connectTimeout)
    }
    return await action(sock)
  } finally {
    sock?.destroy()
    for (const client of opened.reverse()) {
      try {
        client.destroy()
      } catch {
        /* ignore */
      }
    }
  }
}

function timeoutMs(value: number): number {
  return Number.isFinite(value) ? Math.min(60000, Math.max(500, value)) : 20000
}

/** Target TCP reachability; jump hosts authenticate using their saved default accounts. */
export async function networkTest(input: NetworkTestInput): Promise<NetworkTestResult> {
  const started = Date.now()
  try {
    await withRoute(input, async (sock) => {
      if (sock) return
      await new Promise<void>((resolve, reject) => {
        const socket = new Socket()
        let settled = false
        const timer = setTimeout(
          () => finish(new Error('TCP connection timed out')),
          timeoutMs(input.connectTimeout)
        )
        const finish = (error?: Error): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          socket.destroy()
          if (error) reject(error)
          else resolve()
        }
        socket.once('error', finish)
        socket.once('close', () => finish(new Error('TCP connection closed')))
        try {
          socket.connect(input.port, input.host, () => finish())
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)))
        }
      })
    })
    return { ok: true, durationMs: Date.now() - started }
  } catch (error) {
    return {
      ok: false,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function testAccounts(
  input: NetworkTestInput & { accounts: AccountTestInput[] }
): Promise<AccountsTestResult> {
  if (
    !Array.isArray(input.accounts) ||
    !input.accounts.length ||
    input.accounts.length > 50 ||
    new Set(input.accounts.map((account) => account.id)).size !== input.accounts.length
  )
    throw new Error('Provide 1 to 50 distinct accounts')
  const network = await networkTest(input)
  const results: AccountsTestResult['accounts'] = []
  // One attempt per account, sequentially, to avoid authentication bursts.
  for (const account of input.accounts) {
    const base = { accountId: account.id }
    if (!network.ok) results.push({ ...base, status: 'skipped', reason: 'network' })
    else if (account.authType === 'manual')
      results.push({ ...base, status: 'skipped', reason: 'manual' })
    else if (
      !account.username?.trim() ||
      !['password', 'privateKey'].includes(account.authType) ||
      (account.authType === 'privateKey' && !account.privateKey?.trim())
    )
      results.push({ ...base, status: 'skipped', reason: 'incomplete' })
    else {
      try {
        await sshTest({ ...input, ...account, username: account.username.trim() })
        results.push({ ...base, status: 'available' })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        results.push({
          ...base,
          status: 'failed',
          reason: /authentication|auth fail/i.test(message) ? 'authentication' : 'connection',
          error: message
        })
      }
    }
  }
  return { network, accounts: results }
}
