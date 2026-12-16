import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createFlightBookingApi } from '../united-bot/flight-booking-api.js'
import { createFlightStore, hashBookingCode } from '../united-bot/flight-store.js'

async function createTempStore(t, options) {
  const directory = await mkdtemp(join(tmpdir(), 'united-flight-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = createFlightStore(join(directory, 'event-flights.sqlite'), options)
  t.after(() => store.close())
  return store
}

test('flight codes edit and cancel only active flights in their own server', async (t) => {
  const store = await createTempStore(t, { generateFlightCode: () => 'ABCDEF12' })
  const flight = await store.create({
    guildId: 'guild-one',
    flightNumber: 'UAL123',
    flightAt: '2026-12-03T18:00',
  })

  assert.equal(flight.code, 'ABCDEF12')
  assert.equal(await store.edit('guild-two', flight.code, { flightNumber: 'OTHER' }), undefined)
  const edited = await store.edit('guild-one', flight.code.toLowerCase(), { flightNumber: 'UAL456' })
  assert.equal(edited.flightNumber, 'UAL456')
  assert.equal((await store.listActive('guild-one')).length, 1)

  const cancelled = await store.cancel('guild-one', flight.code)
  assert.equal(cancelled.status, 'cancelled')
  assert.deepEqual(await store.listActive('guild-one'), [])
  assert.equal(await store.cancel('guild-one', flight.code), undefined)
})

test('flight store migrates existing JSON events and bookings once', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'united-flight-migration-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const legacyFilePath = join(directory, 'event-flights.json')
  const legacyFlight = {
    guildId: 'guild-one',
    code: 'ABCDEF12',
    publicId: '0123456789abcdef0123',
    status: 'active',
    flightNumber: 'UAL123',
  }
  const legacyBooking = {
    id: 'booking-id',
    guildId: 'guild-one',
    publicId: legacyFlight.publicId,
    flightCode: legacyFlight.code,
    userId: 'pilot-id',
    bookingCodeHash: hashBookingCode('123456'),
    bookingReference: 'REFERENCE',
    expiresAt: '2099-12-03T01:00:00.000Z',
    status: 'pending',
  }
  await writeFile(legacyFilePath, JSON.stringify({ flights: [legacyFlight], bookings: [legacyBooking] }))

  const databasePath = join(directory, 'event-flights.sqlite')
  const store = createFlightStore(databasePath, { legacyFilePath })
  t.after(() => store.close())
  assert.deepEqual(await store.get('guild-one', 'ABCDEF12'), legacyFlight)
  assert.equal((await store.confirmBooking({
    guildId: 'guild-one',
    userId: 'pilot-id',
    bookingCodeHash: hashBookingCode('123456'),
  })).status, 'confirmed')
  store.close()

  const reopened = createFlightStore(databasePath, {
    legacyFilePath,
    generateFlightCode: () => 'UNUSED99',
  })
  t.after(() => reopened.close())
  assert.deepEqual(await reopened.get('guild-one', 'ABCDEF12'), legacyFlight)
  assert.equal((await reopened.listActive('guild-one')).length, 1)
  assert.equal(await reopened.create({
    guildId: 'guild-one',
    flightNumber: 'UAL456',
  }).then(({ code }) => code), 'UNUSED99')
})

test('booking confirmations are member-bound, one-use, and return no private management code', async (t) => {
  const store = await createTempStore(t, { generateBookingCode: () => '123456' })
  const flight = await store.create({
    guildId: '12345678901234567',
    flightNumber: 'UAL123',
    departure: 'KJFK',
    arrival: 'EGLL',
    boardingTime: '17:30',
    departureTime: '18:00',
    aircraft: 'Boeing 777',
    flightAt: '2026-12-03T18:00',
    game: 'PTFS',
    createdBy: 'moderator-id',
    channelId: 'channel-id',
    messageId: 'message-id',
  })
  const sentMessages = []
  const client = {
    guilds: {
      async fetch() {
        return { members: { async fetch() { return {} } } }
      },
    },
    users: {
      async fetch() {
        return { async send(message) { sentMessages.push(message.content) } }
      },
    },
  }
  const api = createFlightBookingApi({
    store,
    client,
    guildId: '12345678901234567',
    allowedOrigin: 'https://unitedairlinesptfs.github.io',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { id: '12345678901234567', username: 'Pilot' }
      },
    }),
    logger: { error() {} },
  })
  const address = await api.start()
  t.after(() => api.stop())
  const baseUrl = `http://127.0.0.1:${address.port}`
  const headers = {
    Authorization: 'Bearer discord-oauth-token',
    Origin: 'https://unitedairlinesptfs.github.io',
    'Content-Type': 'application/json',
  }

  const flightsResponse = await fetch(`${baseUrl}/api/flights`, { headers })
  const { flights } = await flightsResponse.json()
  assert.equal(flightsResponse.status, 200)
  assert.equal(flights.length, 1)
  assert.equal(flights[0].publicId, flight.publicId)
  assert.equal('code' in flights[0], false)
  assert.equal('createdBy' in flights[0], false)

  const invalidBody = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers,
    body: 'null',
  })
  assert.equal(invalidBody.status, 400)

  const bookingResponse = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ publicId: flight.publicId }),
  })
  assert.equal(bookingResponse.status, 201)
  assert.match(sentMessages[0], /123456/)
  assert.equal((await store.confirmBooking({
    guildId: '12345678901234567',
    userId: '12345678901234568',
    bookingCodeHash: hashBookingCode('123456'),
  })).status, 'invalid-code')

  const confirmationResponse = await fetch(`${baseUrl}/api/bookings/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ code: '123456' }),
  })
  const confirmation = await confirmationResponse.json()
  assert.equal(confirmationResponse.status, 200)
  assert.equal(confirmation.boardingPass.flightNumber, 'UAL123')
  assert.equal(confirmation.discordDmSent, true)
  assert.match(sentMessages[1], /BOARDING PASS/)

  const secondConfirmation = await fetch(`${baseUrl}/api/bookings/confirm`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ code: '123456' }),
  })
  assert.equal(secondConfirmation.status, 400)
})

test('booking API rejects unapproved website origins and unauthenticated requests', async (t) => {
  const store = await createTempStore(t)
  const api = createFlightBookingApi({
    store,
    client: { guilds: { async fetch() { throw new Error('Should not be called') } } },
    guildId: '12345678901234567',
    allowedOrigin: 'https://unitedairlinesptfs.github.io',
    logger: { error() {} },
  })
  const address = await api.start()
  t.after(() => api.stop())
  const baseUrl = `http://127.0.0.1:${address.port}`

  const health = await fetch(`${baseUrl}/health`)
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { status: 'ok' })

  const deniedOrigin = await fetch(`${baseUrl}/api/flights`, {
    headers: { Origin: 'https://example.com' },
  })
  assert.equal(deniedOrigin.status, 403)
  const unauthenticated = await fetch(`${baseUrl}/api/flights`, {
    headers: { Origin: 'https://unitedairlinesptfs.github.io' },
  })
  assert.equal(unauthenticated.status, 401)
})
