import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { commands } from '../senti-bot/commands.js'
import { createConfigStore } from '../senti-bot/config-store.js'
import { createInviteButtonRow, SENTIBOT_INVITE_URL } from '../senti-bot/invite.js'
import {
  createSpamTracker,
  findRestrictedWord,
  normalizeRestrictedWord,
  scheduleWarningDeletion,
} from '../senti-bot/moderation.js'
import {
  createStaffApplicationButtons,
  createStaffApplicationModal,
  createStaffDecisionModal,
  parseStaffDecisionButton,
  parseStaffDecisionModal,
  STAFF_APPLICATION_MODAL_ID,
  STAFF_APPLICATION_QUESTIONS,
} from '../senti-bot/staff-application.js'
import { createStaffApplicationStore } from '../senti-bot/staff-application-store.js'

test('restricted words match whole words and phrases without case or accent differences', () => {
  assert.equal(findRestrictedWord('This has ÉXAMPLE phrase!', ['example phrase']), 'example phrase')
  assert.equal(findRestrictedWord('examples are allowed', ['example']), undefined)
  assert.equal(findRestrictedWord('unexampled', ['example']), undefined)
})

test('restricted words are normalized and invalid entries are rejected', () => {
  assert.equal(normalizeRestrictedWord('  Éxample  '), 'example')
  assert.throws(() => normalizeRestrictedWord('   '), /at least one letter or number/)
})

test('spam tracker triggers at the configured threshold and forgets expired messages', () => {
  const tracker = createSpamTracker({ windowMs: 5_000, messageLimit: 3 })
  assert.equal(tracker.record('guild', 'user', 1_000), false)
  assert.equal(tracker.record('guild', 'user', 2_000), false)
  assert.equal(tracker.record('guild', 'user', 3_000), true)
  assert.equal(tracker.record('guild', 'user', 8_001), false)
  assert.equal(tracker.record('guild', 'user', 8_002), false)
  assert.equal(tracker.record('guild', 'user', 8_003), true)
})

test('default anti-spam threshold triggers on the fifth message within five seconds', () => {
  const tracker = createSpamTracker()
  for (let message = 0; message < 4; message += 1) {
    assert.equal(tracker.record('guild', 'user', 1_000 + message * 500), false)
  }
  assert.equal(tracker.record('guild', 'user', 3_000), true)
})

test('automod warning is scheduled for deletion after five seconds', async () => {
  let callback
  let delay
  let deleted = false
  const warning = { delete: async () => { deleted = true } }

  scheduleWarningDeletion(warning, (scheduledCallback, scheduledDelay) => {
    callback = scheduledCallback
    delay = scheduledDelay
  })

  assert.equal(delay, 5_000)
  assert.equal(deleted, false)
  callback()
  await Promise.resolve()
  assert.equal(deleted, true)
})

test('configuration persists welcome settings and restricted words per guild', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sentibot-config-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const filePath = join(directory, 'data', 'config.json')
  const store = createConfigStore(filePath)

  await Promise.all([
    store.setWelcome('guild', 'channel', 'role'),
    store.addForbiddenWord('guild', 'Restricted Phrase'),
  ])
  assert.deepEqual(await store.getGuild('guild'), {
    welcomeChannelId: 'channel',
    starterRoleId: 'role',
    forbiddenWords: ['restricted phrase'],
  })
  assert.equal(await store.addForbiddenWord('guild', 'RESTRICTED PHRASE'), false)
  assert.equal(await store.removeForbiddenWord('guild', 'restricted phrase'), true)
  assert.deepEqual(JSON.parse(await readFile(filePath, 'utf8')).guild.forbiddenWords, [])
})

test('SentiBot registers setup, filter-word, and purge commands', () => {
  assert.deepEqual(commands.map(({ name }) => name), [
    'invite',
    'staff-apply',
    'setup',
    'filter-word',
    'purge',
  ])
  const purge = commands.find(({ name }) => name === 'purge')
  assert.equal(purge.options[0].min_value, 1)
  assert.equal(purge.options[0].max_value, 100)
})

test('/invite provides the requested Discord authorization link', () => {
  const [row] = createInviteButtonRow()
  assert.equal(row.toJSON().components[0].url, SENTIBOT_INVITE_URL)
  assert.equal(
    SENTIBOT_INVITE_URL,
    'https://discord.com/oauth2/authorize?client_id=1577125848530681886&permissions=8&integration_type=0&scope=bot+applications.commands',
  )
})

test('staff application modal requires five substantial, focused answers', () => {
  const modal = createStaffApplicationModal().toJSON()
  assert.equal(modal.custom_id, STAFF_APPLICATION_MODAL_ID)
  assert.equal(modal.components.length, 5)
  assert.deepEqual(
    modal.components.map((row) => row.components[0].custom_id),
    STAFF_APPLICATION_QUESTIONS.map(({ id }) => id),
  )
  assert.ok(modal.components.every((row) => row.components[0].required && row.components[0].min_length === 20))
})

test('staff review buttons open a reason-required approve or reject modal', () => {
  const applicationId = '01234567-89ab-cdef-0123-456789abcdef'
  for (const decision of ['approve', 'reject']) {
    const [row] = createStaffApplicationButtons(applicationId)
    const button = row.toJSON().components.find((component) => component.label.toLowerCase() === decision)
    assert.deepEqual(parseStaffDecisionButton(button.custom_id), { decision, applicationId })

    const modal = createStaffDecisionModal(decision, applicationId).toJSON()
    assert.deepEqual(parseStaffDecisionModal(modal.custom_id), { decision, applicationId })
    assert.equal(modal.components[0].components[0].required, true)
    assert.equal(modal.components[0].components[0].min_length, 10)
  }
})

test('staff application decisions are persisted once and cannot be overwritten', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'sentibot-applications-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const filePath = join(directory, 'data', 'staff-applications.json')
  const store = createStaffApplicationStore(filePath)
  const application = {
    id: 'application-id',
    guildId: 'guild',
    channelId: 'channel',
    messageId: 'message',
    applicantId: 'applicant',
    status: 'pending',
  }
  await store.add(application)

  const [approved, overwritten] = await Promise.all([
    store.decide(application.id, { status: 'approved', reason: 'Strong roleplay judgment.' }),
    store.decide(application.id, { status: 'rejected', reason: 'Insufficient detail provided.' }),
  ])
  assert.equal(approved.status, 'approved')
  assert.equal(overwritten, undefined)
  assert.equal((await store.get(application.id)).status, 'approved')
})
