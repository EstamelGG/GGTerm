import { afterEach, expect, it, vi } from 'vitest'
import { createServer, connect, type Socket } from 'node:net'
import { Server, utils, type Connection } from 'ssh2'
import type { HostConnection } from '../src/shared/types'
import type { AccountTestInput, NetworkTestInput } from '../src/shared/connectionTest'
const state = vi.hoisted(() => ({ hosts: [] as HostConnection[] }))
vi.mock('../src/main/data/connections', () => ({ listConnections: () => state.hosts }))
vi.mock('../src/main/data/secrets', () => ({
  loadSecrets: () => ({ password: 'good', privateKey: '', passphrase: '' })
}))
vi.mock('../src/main/ssh/hostKeys', () => ({
  createHostVerifier: () => ({ verify: () => true, error: () => null })
}))
import { networkTest, sshTest, testAccounts } from '../src/main/sshTest'

const peers = new Set<Connection | Socket>()
const servers: Array<Server | ReturnType<typeof createServer>> = []
afterEach(async () => {
  for (const peer of peers) {
    if ('destroy' in peer) peer.destroy()
    else peer.end()
  }
  peers.clear()
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
  )
  state.hosts = []
})
const key = utils.generateKeyPairSync('ecdsa', { bits: 256 }).private
const attempts: string[] = []
async function server(jump = false): Promise<number> {
  attempts.length = 0
  const ssh = new Server({ hostKeys: [key] }, (peer) => {
    peers.add(peer)
    peer.on('error', () => {})
    peer.on('close', () => peers.delete(peer))
    peer.on('authentication', (ctx) => {
      if (ctx.method === 'password') {
        attempts.push(ctx.username)
        if (ctx.password === 'good') {
          ctx.accept()
          return
        }
      }
      ctx.reject(['password'])
    })
    if (jump)
      peer.on('tcpip', (accept, reject, info) => {
        const socket = connect(info.destPort, info.destIP)
        peers.add(socket)
        socket.on('error', () => {
          reject()
          socket.destroy()
        })
        socket.once('connect', () => {
          const channel = accept()
          channel.on('error', () => {})
          socket.pipe(channel).pipe(socket)
        })
      })
  })
  servers.push(ssh)
  await new Promise<void>((resolve) => ssh.listen(0, '127.0.0.1', resolve))
  return (ssh.address() as { port: number }).port
}
const target = (port: number): NetworkTestInput => ({
  host: '127.0.0.1',
  port,
  connectTimeout: 1000,
  jumpHostIds: [] as string[]
})
const account = (id: string, password = 'good'): AccountTestInput => ({
  id,
  username: id,
  authType: 'password' as const,
  password,
  privateKey: '',
  passphrase: ''
})

it('checks TCP connectivity without authenticating, and continues after a rejected account', async () => {
  const port = await server()
  expect((await networkTest(target(port))).ok).toBe(true)
  expect(attempts).toEqual([])
  const result = await testAccounts({
    ...target(port),
    accounts: [
      account('first'),
      account('bad', 'wrong'),
      account('last'),
      { ...account('manual'), authType: 'manual' }
    ]
  })
  expect(result.network.ok).toBe(true)
  expect(result.accounts).toMatchObject([
    { accountId: 'first', status: 'available' },
    { accountId: 'bad', status: 'failed', reason: 'authentication' },
    { accountId: 'last', status: 'available' },
    { accountId: 'manual', status: 'skipped', reason: 'manual' }
  ])
  expect(attempts).toEqual(['first', 'bad', 'last'])
})

it('skips authentication when the network is unavailable', async () => {
  const port = await server()
  await new Promise<void>((resolve) => servers.pop()!.close(() => resolve()))
  const result = await testAccounts({ ...target(port), accounts: [account('one'), account('two')] })
  expect(result.network.ok).toBe(false)
  expect(result.accounts.map((row) => row.reason)).toEqual(['network', 'network'])
  expect(attempts).toEqual([])
})

it('distinguishes a reachable non-SSH port from a usable account and times out cleanly', async () => {
  const tcp = createServer((socket) => {
    peers.add(socket)
    socket.on('error', () => {})
  })
  servers.push(tcp)
  await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve))
  const port = (tcp.address() as { port: number }).port
  expect((await networkTest(target(port))).ok).toBe(true)
  const result = await testAccounts({
    ...target(port),
    connectTimeout: 500,
    accounts: [account('one')]
  })
  expect(result.accounts[0]).toMatchObject({ status: 'failed', reason: 'connection' })
})

it('checks a forwarded target without using any target credential', async () => {
  const destination = await server()
  const jump = await server(true)
  state.hosts = [
    {
      id: 'jump',
      host: '127.0.0.1',
      port: jump,
      username: 'jump-user',
      authType: 'password'
    } as HostConnection
  ]
  expect((await networkTest({ ...target(destination), jumpHostIds: ['jump'] })).ok).toBe(true)
  expect(attempts).toEqual(['jump-user'])
  await sshTest({ ...target(destination), jumpHostIds: ['jump'], ...account('destination') })
  expect(attempts).toEqual(['jump-user', 'jump-user', 'destination'])
})

it('rejects invalid batches before network activity and handles invalid key material', async () => {
  await expect(testAccounts({ ...target(22), accounts: [] })).rejects.toThrow()
  const port = await server()
  const result = await testAccounts({
    ...target(port),
    accounts: [
      { ...account('key'), authType: 'privateKey', privateKey: 'invalid' },
      account('after')
    ]
  })
  expect(result.accounts.map((row) => row.status)).toEqual(['failed', 'available'])
})
