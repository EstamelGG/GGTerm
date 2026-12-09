const { app } = require('electron')
const { Server, utils } = require('ssh2')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'aterm-agent-accounts-')))
const deadline = setTimeout(() => app.exit(1), 30000)
app
  .whenReady()
  .then(async () => {
    const bundle = path.resolve('node_modules/.cache/agent-accounts.cjs')
    require('esbuild').buildSync({
      stdin: {
        contents: `export * from './src/main/ai/agentLinks'; export { createConnection, listConnections } from './src/main/connections'; export { saveSecrets } from './src/main/data/secrets'; export { connectionTools } from './src/main/ai/tools/connection'; export { ensureLink, sftpOf } from './src/main/ai/tools/shared';`,
        resolveDir: process.cwd(),
        loader: 'ts'
      },
      outfile: bundle,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      packages: 'external'
    })
    const api = require(bundle)
    const attempts = []
    const peers = new Set()
    const server = new Server(
      { hostKeys: [utils.generateKeyPairSync('ecdsa', { bits: 256 }).private] },
      (peer) => {
        peers.add(peer)
        peer.on('error', () => {})
        peer.on('close', () => peers.delete(peer))
        let username
        peer.on('authentication', (ctx) => {
          if (ctx.method !== 'password') return ctx.reject(['password'])
          attempts.push(ctx.username)
          if (ctx.password !== `${ctx.username}-secret`) return ctx.reject(['password'])
          username = ctx.username
          ctx.accept()
        })
        peer.on('ready', () =>
          peer.on('session', (accept) => {
            const session = accept()
            session.on('exec', (accept) => {
              const channel = accept()
              channel.write(username + '\n')
              channel.exit(0)
              channel.end()
            })
            session.on('sftp', (accept) => {
              const channel = accept()
              channel.on('INIT', () => channel.version(3))
              channel.on('REALPATH', (id) =>
                channel.name(id, [{ filename: `/home/${username}`, longname: username, attrs: {} }])
              )
            })
          })
        )
      }
    )
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const secret = (password) => ({ password, privateKey: '', passphrase: '' })
    const host = api.createConnection(
      {
        name: 'Accounts',
        host: '127.0.0.1',
        port: server.address().port,
        username: 'root',
        authType: 'password',
        defaultAccountId: 'admin',
        connectTimeout: 1000,
        accounts: [
          { id: 'admin', alias: '管理员', username: 'root', authType: 'password' },
          { id: 'deploy', alias: '发布', username: 'deploy', authType: 'password' },
          { id: 'duplicate', alias: '管理员', username: 'backup', authType: 'password' },
          { id: 'bad', alias: '失败账号', username: 'rejected', authType: 'password' },
          { id: 'missing', alias: '缺失凭据', username: 'missing', authType: 'password' }
        ]
      },
      {
        accounts: {
          admin: secret('root-secret'),
          deploy: secret('deploy-secret'),
          duplicate: secret('backup-secret'),
          bad: secret('incorrect')
        }
      }
    )
    const run = (owner, name, args = {}) =>
      api.agentConnectionContext.run(owner, () =>
        api.connectionTools
          .find((t) => t.name === name)
          .handler(args, { sessionId: owner, toolCallId: name })
      )
    try {
      const listed = await run('a', 'list_hosts')
      assert.equal(listed[0].accounts.filter((a) => a.alias === '管理员').length, 2)
      assert.ok(!JSON.stringify(listed).includes('secret'))
      const selected = await run('a', 'connect', { hostId: host.id, accountId: 'deploy' })
      assert.equal(selected.account.username, 'deploy')
      const defaultLogin = await run('b', 'connect', { hostId: host.id })
      assert.equal(defaultLogin.account.alias, '管理员')
      assert.deepEqual(attempts, ['deploy', 'root'])
      await api.agentConnectionContext.run('a', async () => {
        const link = await api.ensureLink(host.id)
        assert.equal(link.connectionId, selected.connectionId)
        const username = await new Promise((resolve, reject) =>
          link.activeClient.exec('whoami', (error, channel) => {
            if (error) return reject(error)
            let output = ''
            channel.on('data', (chunk) => (output += chunk.toString()))
            channel.on('close', () => resolve(output.trim()))
          })
        )
        assert.equal(username, 'deploy')
        assert.equal(await api.sftpOf(host.id), link.sftp, 'SFTP reuses the selected transport')
      })
      const rows = await run('a', 'list_connections')
      assert.ok(rows.find((r) => r.mine).address.startsWith('deploy@'))
      assert.equal(rows.find((r) => r.mine).account.alias, '发布')
      await assert.rejects(
        run('a', 'connect', { hostId: host.id, accountId: 'admin' }),
        /disconnect/
      )
      await assert.rejects(
        run('invalid', 'connect', { hostId: host.id, accountId: 'not-an-id' }),
        /Account not found/
      )
      assert.deepEqual(attempts, ['deploy', 'root'])
      await run('a', 'disconnect', { hostId: host.id })
      const switched = await run('a', 'connect', { hostId: host.id, accountId: 'admin' })
      assert.equal(switched.account.alias, '管理员')
      assert.equal(
        (await run('b', 'connect', { hostId: host.id })).connectionId,
        defaultLogin.connectionId
      )
      await assert.rejects(run('bad', 'connect', { hostId: host.id, accountId: 'bad' }), /auth/i)
      assert.equal(attempts.at(-1), 'rejected')
      const before = attempts.length
      api.saveSecrets(host.id, {
        accounts: { admin: secret('root-secret'), deploy: secret('deploy-secret') }
      })
      await assert.rejects(
        run('missing', 'connect', { hostId: host.id, accountId: 'missing' }),
        /credentials.*missing/i
      )
      assert.equal(attempts.length, before, 'missing credentials must not fall back to the default')
      assert.equal(api.listConnections()[0].defaultAccountId, 'admin')
      console.log(
        'PASS: alias discovery without secrets; selected/default login; command and SFTP reuse; actual account reporting; isolated account switching; invalid/missing/rejected accounts never fall back'
      )
    } finally {
      for (const owner of ['a', 'b', 'bad', 'missing'])
        api.agentConnectionContext.run(owner, () => api.disconnectAgentLink(host.id))
      for (const peer of peers) peer.end()
      server.close()
      clearTimeout(deadline)
    }
    app.exit(0)
  })
  .catch((error) => {
    console.error(error)
    clearTimeout(deadline)
    app.exit(1)
  })
