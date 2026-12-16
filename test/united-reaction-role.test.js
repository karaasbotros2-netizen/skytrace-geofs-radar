import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { commands } from '../united-bot/commands.js'
import {
  filterEmergencyAircraft,
  filterQueuedPositions,
  getControllerStatus,
  searchAircraft,
} from '../united-bot/24data.js'
import { createFlightPlanFeed, filterFlightPlans } from '../united-bot/flight-plan-feed.js'
import { createReactionRoleStore, reactionKey } from '../united-bot/reaction-role-store.js'

test('United bot registers reaction, ATIS, controller, flights, emergencies, aircraft, and data commands', () => {
  assert.equal(commands.length, 12)
  assert.equal(commands[0].name, 'reaction-role')
  assert.equal(commands[0].options?.length ?? 0, 0)
  assert.equal(commands[1].name, 'atis')
  assert.equal(commands[1].options[0].name, 'airport')
  assert.equal(commands[1].options[0].required, false)
  assert.equal(commands[2].name, 'controller')
  assert.equal(commands[2].options[0].name, 'airport')
  assert.equal(commands[2].options[0].required, false)
  assert.equal(commands[3].name, 'flights')
  assert.equal(commands[3].options[0].name, 'channel')
  assert.equal(commands[4].name, 'emergencies')
  assert.equal(commands[4].options?.length ?? 0, 0)
  assert.equal(commands[5].name, 'aircraft')
  assert.equal(commands[5].options[0].name, 'flight')
  assert.equal(commands[5].options[0].required, true)
  assert.equal(commands[6].name, 'flightplans')
  assert.equal(commands[6].options[0].name, 'callsign')
  assert.equal(commands[6].options[0].required, false)
  assert.equal(commands[7].name, 'controllercheck')
  assert.equal(commands[7].options[0].name, 'user')
  assert.equal(commands[7].options[0].required, true)
  assert.equal(commands[8].name, 'queues')
  assert.equal(commands[8].options[0].name, 'airport')
  assert.equal(commands[8].options[0].required, true)
  assert.equal(commands[9].name, 'createflight')
  assert.equal(commands[9].options.length, 14)
  assert.equal(commands[9].options.find(({ name }) => name === 'flight-at').required, true)
  assert.equal(commands[9].options.find(({ name }) => name === 'first-officer').required, false)
  assert.equal(commands[10].name, 'editflight')
  assert.equal(commands[10].options.length, 15)
  assert.equal(commands[10].options[0].name, 'code')
  assert.equal(commands[10].options[0].required, true)
  assert.equal(commands[10].options.find(({ name }) => name === 'flight-at').required, false)
  assert.equal(commands[11].name, 'cancelflight')
  assert.equal(commands[11].options[0].name, 'code')
})

test('/queues filters to queued positions at the requested airport', () => {
  const positions = [
    { airport: 'IRFD', position: 'TWR', queue: ['PilotA'] },
    { airport: 'IRFD', position: 'GND', queue: [] },
    { airport: 'IGRV', position: 'TWR', queue: ['PilotB'] },
  ]
  assert.deepEqual(filterQueuedPositions(positions, 'irfd'), [positions[0]])
  assert.deepEqual(filterQueuedPositions(positions, 'IRFD').map(({ position }) => position), ['TWR'])
  assert.throws(() => filterQueuedPositions({}, 'IRFD'), /controllers response was not an array/)
})

test('/controllercheck rejects invalid Discord IDs before requesting 24data', async () => {
  await assert.rejects(getControllerStatus('not-a-discord-id'), /valid Discord user ID/)
})

test('/flightplans filters callsign and realcallsign case-insensitively', () => {
  const entries = [
    { plan: { callsign: 'Reunited-123', realcallsign: 'UAL123' } },
    { plan: { callsign: 'Belta-456', realcallsign: 'BTA456' } },
  ]
  assert.deepEqual(filterFlightPlans(entries, 'reunited'), [entries[0]])
  assert.deepEqual(filterFlightPlans(entries, 'bta'), [entries[1]])
  assert.deepEqual(filterFlightPlans(entries), entries)
  assert.deepEqual(filterFlightPlans(entries, 'missing'), [])
})

test('/flightplans feed connects once and stores main and event plan events', () => {
  class FakeWebSocket {
    static instances = []

    constructor(url) {
      this.url = url
      this.listeners = new Map()
      FakeWebSocket.instances.push(this)
    }

    addEventListener(name, listener) {
      this.listeners.set(name, listener)
    }

    emit(name, event) {
      this.listeners.get(name)?.(event)
    }

    close() {
      this.emit('close', {})
    }
  }

  const feed = createFlightPlanFeed({
    WebSocketImpl: FakeWebSocket,
    logger: { info() {}, error() {} },
  })
  feed.start()
  assert.equal(FakeWebSocket.instances.length, 1)
  assert.equal(FakeWebSocket.instances[0].url, 'wss://24data.ptfs.app/wss')
  FakeWebSocket.instances[0].emit('message', {
    data: JSON.stringify({
      t: 'FLIGHT_PLAN',
      s: '2026-12-02T23:00:00.000Z',
      d: { callsign: 'Reunited-123', realcallsign: 'UAL123' },
    }),
  })
  FakeWebSocket.instances[0].emit('message', {
    data: JSON.stringify({
      t: 'EVENT_FLIGHT_PLAN',
      d: { callsign: 'Belta-456' },
    }),
  })
  assert.deepEqual(
    feed.getRecent().map(({ server, plan }) => [server, plan.callsign]),
    [['Event', 'Belta-456'], ['Main', 'Reunited-123']],
  )
  assert.deepEqual(feed.getRecent('UAL123').map(({ plan }) => plan.callsign), ['Reunited-123'])
  feed.stop()
})

test('/emergencies includes only aircraft reporting an emergency', () => {
  assert.deepEqual(
    filterEmergencyAircraft({
      'United-1001': { isEmergencyOccuring: true },
      'United-1002': { isEmergencyOccuring: false },
      'United-1003': {},
    }),
    [['United-1001', { isEmergencyOccuring: true }]],
  )
  assert.deepEqual(filterEmergencyAircraft({}), [])
  assert.throws(() => filterEmergencyAircraft([]), /aircraft object/)
})

test('/aircraft search matches call signs case-insensitively and displays them in CAPS', () => {
  const data = {
    'Reunited-2723': { playerName: 'PilotA' },
    'Belta-1001': { playerName: 'PilotB' },
    'Shamrock-1337': { playerName: 'PilotC' },
  }
  assert.deepEqual(
    searchAircraft(data, 'reunited'),
    [['REUNITED-2723', { playerName: 'PilotA' }]],
  )
  assert.deepEqual(
    searchAircraft(data, 'BELTA'),
    [['BELTA-1001', { playerName: 'PilotB' }]],
  )
  assert.deepEqual(searchAircraft(data, 'NO MATCH'), [])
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
