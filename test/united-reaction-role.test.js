import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { commands } from '../united-bot/commands.js'
import { createReactionRoleStore, reactionKey } from '../united-bot/reaction-role-store.js'

test('/reaction-role is a single command that posts the configured board', () => {
  assert.equal(commands.length, 3)
  assert.equal(commands[0].name, 'reaction-role')
  assert.equal(commands[0].options?.length ?? 0, 0)
  assert.equal(commands[1].name, 'atis')
  assert.equal(commands[1].options[0].name, 'airport')
  assert.equal(commands[1].options[0].required, false)
  assert.equal(commands[2].name, 'controller')
  assert.equal(commands[2].options[0].name, 'airport')
  assert.equal(commands[2].options[0].required, false)
})

test('reaction keys match Unicode and custom emoji event formats', () => {
  assert.equal(reactionKey('✈️'), reactionKey({ id: null, name: '✈️' }))
  assert.equal(reactionKey('<:united:12345678901234567>'), reactionKey({ id: '12345678901234567', name: 'united' }))
  assert.equal(reactionKey('<a:united:12345678901234567>'), reactionKey({ id: '12345678901234567', name: 'united' }))
})

test('reaction-role mappings persist and reject conflicting roles for the same reaction', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'united-reaction-role-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const filePath = join(directory, 'data', 'reaction-roles.json')
  const store = createReactionRoleStore(filePath)
  const mapping = {
    guildId: 'guild',
    channelId: 'channel',
    messageId: 'message',
    emoji: '<:united:12345678901234567>',
    roleId: 'role',
  }

  assert.equal(await store.find('guild', 'message', { id: '12345678901234567', name: 'united' }), undefined)
  assert.equal(await store.add(mapping), true)
  assert.equal(await store.add(mapping), false)
  assert.deepEqual(await store.find('guild', 'message', { id: '12345678901234567', name: 'united' }), mapping)
  await assert.rejects(store.add({ ...mapping, roleId: 'another-role' }), /different role/)
  assert.equal(await store.remove('guild', 'message', { id: '12345678901234567', name: 'united' }), true)
  assert.equal(await store.remove('guild', 'message', mapping.emoji), false)
  assert.deepEqual(JSON.parse(await readFile(filePath, 'utf8')), [])
})
