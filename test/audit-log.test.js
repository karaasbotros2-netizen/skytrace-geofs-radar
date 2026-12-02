import assert from 'node:assert/strict'
import test from 'node:test'
import { createCommandAuditor } from '../bot/audit-log.js'

test('command audit sends only command metadata and outcome to its recipient', async () => {
  let recipientId
  let message
  const client = {
    users: {
      fetch: async (id) => {
        recipientId = id
        return { send: async (payload) => { message = payload } }
      },
    },
  }
  const notify = createCommandAuditor(client, 'audit-recipient')

  await notify({
    guildId: 'guild-id',
    guild: { name: 'PTFS Server' },
    commandName: 'announce',
    user: { username: 'Pilot', id: 'pilot-id' },
    options: { getString: () => 'private announcement content' },
  }, true)

  const embed = message.embeds[0].toJSON()
  assert.equal(recipientId, 'audit-recipient')
  assert.equal(embed.title, 'Command activity audit')
  assert.equal(embed.description, '/announce completed successfully.')
  assert.match(JSON.stringify(embed.fields), /pilot-id/)
  assert.match(JSON.stringify(embed.fields), /guild-id/)
  assert.doesNotMatch(JSON.stringify(message), /private announcement content/)
  assert.deepEqual(message.allowedMentions, { parse: [] })
})

test('command audit ignores direct messages and reports failed commands', async () => {
  let sendCount = 0
  let message
  const client = {
    users: {
      fetch: async () => ({
        send: async (payload) => {
          sendCount += 1
          message = payload
        },
      }),
    },
  }
  const notify = createCommandAuditor(client, 'audit-recipient')
  const interaction = {
    commandName: 'ban',
    guildId: 'guild-id',
    guild: { name: 'PTFS Server' },
    user: { username: 'Moderator', id: 'moderator-id' },
  }

  await notify({ ...interaction, guildId: null }, false)
  assert.equal(sendCount, 0)
  await notify({
    ...interaction,
    options: { data: [{ name: 'reason', value: 'private moderation reason' }] },
  }, false, {
    details: 'DiscordAPIError: Missing Permissions; private moderation reason',
    code: 50013,
    fix: 'Grant the bot the required permission.',
  })
  assert.equal(sendCount, 1)

  const embed = message.embeds[0].toJSON()
  assert.match(JSON.stringify(embed.fields), /DiscordAPIError: Missing Permissions/)
  assert.match(JSON.stringify(embed.fields), /Grant the bot the required permission/)
  assert.match(JSON.stringify(embed.fields), /50013/)
  assert.doesNotMatch(JSON.stringify(message), /private moderation reason/)
})
