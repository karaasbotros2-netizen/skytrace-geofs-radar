import { randomBytes, randomInt, createHash } from 'node:crypto'
import Database from 'better-sqlite3'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function hashBookingCode(code) {
  return createHash('sha256').update(code).digest('hex')
}

function parseJson(value, description) {
  try {
    return JSON.parse(value)
  } catch (error) {
    throw new Error(`Could not read ${description} from the SQLite database.`, { cause: error })
  }
}

function readLegacyState(filePath) {
  if (!filePath || !existsSync(filePath)) return { flights: [], bookings: [] }
  const state = parseJson(readFileSync(filePath, 'utf8'), 'legacy flight data')
  if (!state || !Array.isArray(state.flights) || !Array.isArray(state.bookings)) {
    throw new Error('The saved flight data has an invalid format.')
  }
  return state
}

export function createFlightStore(filePath, {
  legacyFilePath,
  generateFlightCode = () => randomBytes(4).toString('hex').toUpperCase(),
  generateBookingCode = () => randomInt(0, 1_000_000).toString().padStart(6, '0'),
} = {}) {
  mkdirSync(dirname(filePath), { recursive: true })
  const database = new Database(filePath)
  database.pragma('journal_mode = WAL')
  database.pragma('foreign_keys = ON')
  database.exec(`
    CREATE TABLE IF NOT EXISTS store_metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS flights (
      code TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      public_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      data_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS flights_guild_status ON flights (guild_id, status);
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      public_id TEXT NOT NULL,
      flight_code TEXT NOT NULL,
      user_id TEXT NOT NULL,
      booking_code_hash TEXT,
      booking_reference TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      status TEXT NOT NULL,
      confirmed_at TEXT,
      data_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bookings_member_flight ON bookings (guild_id, public_id, user_id);
    CREATE INDEX IF NOT EXISTS bookings_code ON bookings (guild_id, user_id, booking_code_hash, status);
  `)

  const insertFlight = database.prepare(`
    INSERT INTO flights (code, guild_id, public_id, status, data_json)
    VALUES (@code, @guildId, @publicId, @status, @dataJson)
  `)
  const updateFlight = database.prepare(`
    UPDATE flights SET status = @status, data_json = @dataJson
    WHERE guild_id = @guildId AND code = @code
  `)
  const insertBooking = database.prepare(`
    INSERT INTO bookings (
      id, guild_id, public_id, flight_code, user_id, booking_code_hash,
      booking_reference, expires_at, status, confirmed_at, data_json
    )
    VALUES (
      @id, @guildId, @publicId, @flightCode, @userId, @bookingCodeHash,
      @bookingReference, @expiresAt, @status, @confirmedAt, @dataJson
    )
  `)
  const updateBooking = database.prepare(`
    UPDATE bookings SET booking_code_hash = @bookingCodeHash, status = @status,
      confirmed_at = @confirmedAt, data_json = @dataJson
    WHERE id = @id
  `)

  function serializeFlight(flight) {
    return {
      code: flight.code,
      guildId: flight.guildId,
      publicId: flight.publicId,
      status: flight.status,
      dataJson: JSON.stringify(flight),
    }
  }

  function serializeBooking(booking) {
    return {
      id: booking.id,
      guildId: booking.guildId,
      publicId: booking.publicId,
      flightCode: booking.flightCode,
      userId: booking.userId,
      bookingCodeHash: booking.bookingCodeHash ?? null,
      bookingReference: booking.bookingReference,
      expiresAt: booking.expiresAt,
      status: booking.status,
      confirmedAt: booking.confirmedAt ?? null,
      dataJson: JSON.stringify(booking),
    }
  }

  const migrateLegacyData = database.transaction((state) => {
    for (const flight of state.flights) insertFlight.run(serializeFlight(flight))
    for (const booking of state.bookings) insertBooking.run(serializeBooking(booking))
    database.prepare('INSERT INTO store_metadata (key, value) VALUES (?, ?)')
      .run('legacy-json-import-v1', new Date().toISOString())
  })

  const hasCompletedMigration = database.prepare(
    'SELECT 1 FROM store_metadata WHERE key = ?',
  ).get('legacy-json-import-v1')
  if (!hasCompletedMigration) migrateLegacyData(readLegacyState(legacyFilePath))

  function readFlight(row) {
    return row ? parseJson(row.data_json, `flight ${row.code}`) : undefined
  }

  function readBooking(row) {
    return row ? parseJson(row.data_json, `booking ${row.id}`) : undefined
  }

  function getActiveFlight(guildId, code) {
    return readFlight(database.prepare(`
      SELECT code, data_json FROM flights
      WHERE guild_id = ? AND code = ? AND status = 'active'
    `).get(guildId, code.toUpperCase()))
  }

  return {
    async listActive(guildId) {
      return database.prepare(`
        SELECT code, data_json FROM flights
        WHERE guild_id = ? AND status = 'active'
      `).all(guildId).map(readFlight)
    },
    async get(guildId, code) {
      const row = database.prepare(`
        SELECT code, data_json FROM flights WHERE guild_id = ? AND code = ?
      `).get(guildId, code.toUpperCase())
      return readFlight(row)
    },
    async create(flight) {
      return database.transaction(() => {
        let code
        for (let attempt = 0; attempt < 10; attempt += 1) {
          code = generateFlightCode().toUpperCase()
          if (!database.prepare('SELECT 1 FROM flights WHERE code = ?').get(code)) break
          code = undefined
        }
        if (!code) throw new Error('Could not generate a unique flight code.')
        const created = {
          ...flight,
          code,
          publicId: randomBytes(10).toString('hex'),
          status: 'active',
        }
        insertFlight.run(serializeFlight(created))
        return created
      })()
    },
    async edit(guildId, code, changes) {
      return database.transaction(() => {
        const flight = getActiveFlight(guildId, code)
        if (!flight) return undefined
        Object.assign(flight, changes, { updatedAt: new Date().toISOString() })
        updateFlight.run({
          status: flight.status,
          dataJson: JSON.stringify(flight),
          guildId,
          code: flight.code,
        })
        return flight
      })()
    },
    async cancel(guildId, code) {
      return database.transaction(() => {
        const flight = getActiveFlight(guildId, code)
        if (!flight) return undefined
        flight.status = 'cancelled'
        flight.cancelledAt = new Date().toISOString()
        updateFlight.run({
          status: flight.status,
          dataJson: JSON.stringify(flight),
          guildId,
          code: flight.code,
        })
        return flight
      })()
    },
    async createBooking({ guildId, publicId, userId, bookingCodeHash, bookingReference, expiresAt }) {
      return database.transaction(() => {
        const flightRow = database.prepare(`
          SELECT code, data_json FROM flights
          WHERE guild_id = ? AND public_id = ? AND status = 'active'
        `).get(guildId, publicId)
        const flight = readFlight(flightRow)
        if (!flight) return { status: 'flight-not-found' }
        const existing = database.prepare(`
          SELECT 1 FROM bookings
          WHERE guild_id = ? AND public_id = ? AND user_id = ?
            AND (status = 'confirmed' OR (status = 'pending' AND expires_at > ?))
        `).get(guildId, publicId, userId, new Date().toISOString())
        if (existing) return { status: 'already-booked' }

        const booking = {
          id: randomBytes(12).toString('hex'),
          guildId,
          publicId,
          flightCode: flight.code,
          userId,
          bookingCodeHash,
          bookingReference,
          expiresAt,
          status: 'pending',
        }
        insertBooking.run(serializeBooking(booking))
        return { status: 'created', booking, flight }
      })()
    },
    async removePendingBooking(bookingId) {
      return database.prepare(`
        DELETE FROM bookings WHERE id = ? AND status = 'pending'
      `).run(bookingId).changes > 0
    },
    async confirmBooking({ guildId, userId, bookingCodeHash }) {
      return database.transaction(() => {
        const row = database.prepare(`
          SELECT * FROM bookings
          WHERE guild_id = ? AND user_id = ? AND booking_code_hash = ? AND status = 'pending'
        `).get(guildId, userId, bookingCodeHash)
        const booking = readBooking(row)
        if (!booking) return { status: 'invalid-code' }
        if (Date.parse(booking.expiresAt) <= Date.now()) {
          booking.status = 'expired'
          updateBooking.run({
            bookingCodeHash: booking.bookingCodeHash ?? null,
            status: booking.status,
            confirmedAt: booking.confirmedAt ?? null,
            dataJson: JSON.stringify(booking),
            id: booking.id,
          })
          return { status: 'expired' }
        }
        const flight = getActiveFlight(guildId, booking.flightCode)
        if (!flight) {
          booking.status = 'flight-cancelled'
          updateBooking.run({
            bookingCodeHash: booking.bookingCodeHash ?? null,
            status: booking.status,
            confirmedAt: booking.confirmedAt ?? null,
            dataJson: JSON.stringify(booking),
            id: booking.id,
          })
          return { status: 'flight-cancelled' }
        }
        booking.status = 'confirmed'
        booking.confirmedAt = new Date().toISOString()
        delete booking.bookingCodeHash
        updateBooking.run({
          bookingCodeHash: null,
          status: booking.status,
          confirmedAt: booking.confirmedAt,
          dataJson: JSON.stringify(booking),
          id: booking.id,
        })
        return { status: 'confirmed', booking, flight }
      })()
    },
    generateBookingCode,
    close() {
      if (database.open) database.close()
    },
  }
}
