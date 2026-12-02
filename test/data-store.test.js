import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDataStore, FIRST_CLASS_COST } from '../bot/data-store.js'

test('activity earns at most one point per five-minute window and persists', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lufthansa-bot-'))
  const filePath = join(directory, 'bot-data.json')
  try {
    const store = createDataStore(filePath)
    assert.equal(await store.awardActivity('guild', 'pilot', 1_000_000), true)
    assert.equal(await store.awardActivity('guild', 'pilot', 1_001_000), false)
    assert.equal(await store.getPoints('guild', 'pilot'), 1)
    assert.equal(await createDataStore(filePath).getPoints('guild', 'pilot'), 1)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('first-class redemption deducts points only when the balance is sufficient', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lufthansa-bot-'))
  try {
    const store = createDataStore(join(directory, 'bot-data.json'))
    assert.equal(await store.redeemFirstClass('guild', 'pilot'), false)
    for (let point = 0; point < FIRST_CLASS_COST; point += 1) {
      await store.awardActivity('guild', 'pilot', 2_000_000 + point * 5 * 60 * 1000)
    }
    assert.equal(await store.redeemFirstClass('guild', 'pilot'), true)
    assert.equal(await store.getPoints('guild', 'pilot'), 0)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
