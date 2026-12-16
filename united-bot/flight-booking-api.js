import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { hashBookingCode } from './flight-store.js'

const BOOKING_CODE_LIFETIME_MS = 10 * 60 * 1000
const RATE_WINDOW_MS = 10 * 60 * 1000
const MAX_CONFIRM_ATTEMPTS = 5
const MAX_BOOKING_REQUESTS = 3
const MAX_BODY_BYTES = 16 * 1024

function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

async function readJsonBody(request) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) throw Object.assign(new Error('Request body is too large.'), { status: 413 })
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw Object.assign(new Error('Request body must be a JSON object.'), { status: 400 })
    }
    return body
  } catch {
    throw Object.assign(new Error('Request body must be a JSON object.'), { status: 400 })
  }
}

function validateFlightForWebsite(flight) {
  const { code, guildId, channelId, messageId, createdBy, updatedAt, cancelledAt, status, ...publicFlight } = flight
  return publicFlight
}

export function createFlightBookingApi({
  store,
  client,
  guildId,
  allowedOrigin,
  host = '127.0.0.1',
  port = 0,
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  if (!store || !client || !guildId || !allowedOrigin) {
    throw new Error('Flight booking API requires a flight store, Discord client, guild ID, and allowed website origin.')
  }
  if (!/^\d{17,20}$/.test(guildId)) {
    throw new Error('FLIGHT_BOOKING_GUILD_ID must be a valid Discord server ID.')
  }
  let origin
  try {
    origin = new URL(allowedOrigin)
  } catch {
    throw new Error('FLIGHT_BOOKING_ALLOWED_ORIGIN must be an absolute website origin.')
  }
  if (
    origin.origin !== allowedOrigin
    || (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname)))
  ) {
    throw new Error('FLIGHT_BOOKING_ALLOWED_ORIGIN must be an HTTPS origin (HTTP is allowed only for localhost development).')
  }

  const rateLimits = new Map()

  async function getDiscordUser(request) {
    const token = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
    if (!token) throw Object.assign(new Error('Discord sign-in is required.'), { status: 401 })
    const response = await fetchImpl('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status === 401 || response.status === 403) {
      throw Object.assign(new Error('Your Discord sign-in has expired. Sign in again.'), { status: 401 })
    }
    if (!response.ok) throw new Error(`Discord user verification failed with HTTP ${response.status}.`)
    const user = await response.json()
    if (typeof user.id !== 'string' || !/^\d{17,20}$/.test(user.id)) {
      throw new Error('Discord returned an invalid user identity.')
    }
    return user
  }

  async function ensureGuildMember(userId) {
    const guild = await client.guilds.fetch(guildId)
    try {
      await guild.members.fetch(userId)
    } catch (error) {
      if (error.code === 10007) {
        throw Object.assign(new Error('Join the United Airlines PTFS Discord server before booking.'), { status: 403 })
      }
      throw error
    }
  }

  function checkRateLimit(userId, key, maximum) {
    const now = Date.now()
    const rateKey = `${key}:${userId}`
    let bucket = rateLimits.get(rateKey)
    if (!bucket || now - bucket.startedAt >= RATE_WINDOW_MS) {
      bucket = { startedAt: now, count: 0 }
      rateLimits.set(rateKey, bucket)
    }
    bucket.count += 1
    if (bucket.count > maximum) {
      throw Object.assign(new Error('Too many requests. Wait a few minutes and try again.'), { status: 429 })
    }
  }

  async function handle(request, response) {
    const url = new URL(request.url, 'http://localhost')
    if (request.method === 'GET' && url.pathname === '/health') {
      sendJson(response, 200, { status: 'ok' })
      return
    }

    const origin = request.headers.origin
    if (origin !== allowedOrigin) {
      sendJson(response, 403, { error: 'This website is not allowed to use the booking API.' })
      return
    }
    response.setHeader('Access-Control-Allow-Origin', allowedOrigin)
    response.setHeader('Vary', 'Origin')
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')

    if (request.method === 'OPTIONS') {
      response.writeHead(204)
      response.end()
      return
    }

    try {
      const user = await getDiscordUser(request)
      await ensureGuildMember(user.id)
      if (request.method === 'GET' && url.pathname === '/api/flights') {
        const flights = await store.listActive(guildId)
        sendJson(response, 200, { flights: flights.map(validateFlightForWebsite) })
        return
      }

      if (request.method === 'POST' && url.pathname === '/api/bookings') {
        checkRateLimit(user.id, 'booking', MAX_BOOKING_REQUESTS)
        const body = await readJsonBody(request)
        if (typeof body.publicId !== 'string' || !/^[a-f0-9]{20}$/.test(body.publicId)) {
          sendJson(response, 400, { error: 'Choose a valid flight.' })
          return
        }

        const bookingCode = store.generateBookingCode()
        const bookingReference = randomBytes(5).toString('hex').toUpperCase()
        const expiresAt = new Date(Date.now() + BOOKING_CODE_LIFETIME_MS).toISOString()
        const result = await store.createBooking({
          guildId,
          publicId: body.publicId,
          userId: user.id,
          bookingCodeHash: hashBookingCode(bookingCode),
          bookingReference,
          expiresAt,
        })
        if (result.status === 'flight-not-found') {
          sendJson(response, 404, { error: 'That flight is no longer available.' })
          return
        }
        if (result.status === 'already-booked') {
          sendJson(response, 409, { error: 'You already have a pending or confirmed booking for this flight.' })
          return
        }

        try {
          const discordUser = await client.users.fetch(user.id)
          await discordUser.send({
            content: [
              `Your confirmation code for **${result.flight.flightNumber}** is **${bookingCode}**.`,
              'Enter this code on the website within 10 minutes to confirm your booking and receive your boarding pass.',
              'If you did not request this booking, you can ignore this message.',
            ].join('\n'),
            allowedMentions: { parse: [] },
          })
        } catch (error) {
          await store.removePendingBooking(result.booking.id)
          logger.error('Could not send a flight booking confirmation code by Discord DM:', error)
          sendJson(response, 502, { error: 'Could not DM your confirmation code. Check your Discord privacy settings and try again.' })
          return
        }
        sendJson(response, 201, { message: 'A confirmation code was sent to your Discord DMs.', expiresAt })
        return
      }

      if (request.method === 'POST' && url.pathname === '/api/bookings/confirm') {
        checkRateLimit(user.id, 'confirmation', MAX_CONFIRM_ATTEMPTS)
        const body = await readJsonBody(request)
        if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) {
          sendJson(response, 400, { error: 'Enter the six-digit code from your Discord DM.' })
          return
        }
        const result = await store.confirmBooking({
          guildId,
          userId: user.id,
          bookingCodeHash: hashBookingCode(body.code),
        })
        if (result.status !== 'confirmed') {
          const message = {
            'invalid-code': 'That code is invalid or has already been used.',
            expired: 'That code has expired. Start a new booking to receive another code.',
            'flight-cancelled': 'This flight was cancelled, so the booking cannot be confirmed.',
          }[result.status]
          sendJson(response, result.status === 'flight-cancelled' ? 409 : 400, { error: message })
          return
        }

        const boardingPass = {
          reference: result.booking.bookingReference,
          passenger: user.username,
          flightNumber: result.flight.flightNumber,
          departure: result.flight.departure,
          arrival: result.flight.arrival,
          aircraft: result.flight.aircraft,
          boardingTime: result.flight.boardingTime,
          departureTime: result.flight.departureTime,
          flightAt: result.flight.flightAt,
          game: result.flight.game,
        }
        let discordDmSent = true
        try {
          const discordUser = await client.users.fetch(user.id)
          await discordUser.send({
            content: [
              '**UNITED AIRLINES PTFS — BOARDING PASS**',
              `Passenger: ${boardingPass.passenger}`,
              `Flight: ${boardingPass.flightNumber}`,
              `Reference: ${boardingPass.reference}`,
              `Route: ${boardingPass.departure} → ${boardingPass.arrival}`,
              `Boarding: ${boardingPass.boardingTime} UTC`,
              `Departure: ${boardingPass.departureTime} UTC`,
              `Event: ${boardingPass.flightAt} UTC`,
              `Aircraft: ${boardingPass.aircraft}`,
              `Game: ${boardingPass.game}`,
            ].join('\n'),
            allowedMentions: { parse: [] },
          })
        } catch (error) {
          discordDmSent = false
          logger.error('Could not send a confirmed flight boarding pass by Discord DM:', error)
        }
        sendJson(response, 200, { boardingPass, discordDmSent })
        return
      }

      sendJson(response, 404, { error: 'API route not found.' })
    } catch (error) {
      if (error.status) {
        sendJson(response, error.status, { error: error.message })
        return
      }
      logger.error('Flight booking API request failed:', error)
      sendJson(response, 502, { error: 'The booking request could not be completed. Try again shortly.' })
    }
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      logger.error('Flight booking API handler failed:', error)
      if (!response.headersSent) sendJson(response, 500, { error: 'The booking request failed.' })
      else response.destroy(error)
    })
  })

  return {
    server,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () => {
          server.removeListener('error', reject)
          resolve(server.address())
        })
      })
    },
    stop() {
      return new Promise((resolve, reject) => {
        if (!server.listening) return resolve()
        server.close((error) => error ? reject(error) : resolve())
      })
    },
  }
}
