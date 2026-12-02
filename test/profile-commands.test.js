import assert from 'node:assert/strict'
import test from 'node:test'
import { commands } from '../bot/commands.js'
import { setGuildNickname } from '../bot/profile.js'

test('profile and name commands require Manage Server permission and their required inputs', () => {
  const profile = commands.find((command) => command.name === 'profile')
  const name = commands.find((command) => command.name === 'name')

  assert.ok(profile)
  assert.ok(name)
  assert.equal(profile.default_member_permissions, '32')
  assert.equal(profile.options[0].name, 'picture')
  assert.equal(profile.options[0].type, 11)
  assert.equal(profile.options[0].required, true)
  assert.equal(name.default_member_permissions, '32')
  assert.equal(name.options[0].name, 'name')
  assert.equal(name.options[0].required, true)
})

test('/name changes the bot nickname in the current guild', async () => {
  const botMember = { nickname: null, setNickname: async (nickname) => { botMember.nickname = nickname } }
  const guild = { members: { fetchMe: async () => botMember } }

  await setGuildNickname(guild, 'Lufthansa Airlines PTFS', 'Updated by an admin')

  assert.equal(botMember.nickname, 'Lufthansa Airlines PTFS')
})
