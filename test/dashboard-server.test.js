import assert from 'node:assert/strict'
import test from 'node:test'
import { startDashboardServer } from '../bot/dashboard-server.js'

test('local dashboard limits profile changes to same-origin requests', async () => {
  const client = {
    user: {
      username: 'Lufthansa PTFS',
      changes: undefined,
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatar.png',
      async edit(changes) {
        this.changes = changes
        if (changes.username) this.username = changes.username
        return this
      },
    },
  }
  const { server, url } = await startDashboardServer(client, { port: 0 })
  try {
    const unauthorized = await fetch(`${url}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://example.com' },
      body: JSON.stringify({ username: 'Changed Name' }),
    })
    assert.equal(unauthorized.status, 403)
    assert.equal(client.user.username, 'Lufthansa PTFS')

    const updated = await fetch(`${url}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: url },
      body: JSON.stringify({
        username: 'New PTFS Name',
        avatarDataUrl: 'data:image/png;base64,aGVsbG8=',
      }),
    })
    assert.equal(updated.status, 200)
    assert.deepEqual(await updated.json(), {
      username: 'New PTFS Name',
      avatarUrl: 'https://cdn.discordapp.com/avatar.png',
    })
    assert.equal(client.user.changes.username, 'New PTFS Name')
    assert.deepEqual(client.user.changes.avatar, Buffer.from('hello'))
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
})
