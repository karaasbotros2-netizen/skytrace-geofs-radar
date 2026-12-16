const DATA_HOST = 'https://24data.ptfs.app'
const cache = new Map()

async function fetch24Data(route, cacheMs = 6_000) {
  const now = Date.now()
  const cached = cache.get(route)
  if (cached && now - cached.time < cacheMs) return cached.value
  if (cached?.pending) return cached.pending

  const pending = (async () => {
    const response = await fetch(`${DATA_HOST}${route}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (response.status === 503) {
      throw new Error('The ATC 24 data service is temporarily unavailable because the ATC 24 bot is offline.')
    }
    if (!response.ok) {
      throw new Error(`The 24data service returned HTTP ${response.status}.`)
    }
    return response.json()
  })()

  cache.set(route, { time: now, pending })
  try {
    const value = await pending
    cache.set(route, { time: Date.now(), value })
    return value
  } catch (error) {
    cache.delete(route)
    throw error
  }
}

export async function getAtis() {
  return fetch24Data('/atis')
}

export async function getControllers() {
  return fetch24Data('/controllers')
}

export async function getAircraft() {
  return fetch24Data('/acft-data', 3_000)
}

export async function getControllerStatus(discordId) {
  if (!/^\d{17,20}$/.test(discordId)) {
    throw new Error('A valid Discord user ID is required for controller verification.')
  }
  const result = await fetch24Data(`/is-controller/${encodeURIComponent(discordId)}`, 0)
  if (typeof result !== 'boolean') {
    throw new Error('The 24data controller verification response was not a boolean.')
  }
  return result
}

export function filterQueuedPositions(positions, airport) {
  if (!Array.isArray(positions)) {
    throw new Error('The 24data controllers response was not an array.')
  }
  const airportCode = airport.trim().toUpperCase()
  return positions
    .filter((position) =>
      position.airport?.toUpperCase() === airportCode
      && Array.isArray(position.queue)
      && position.queue.length > 0,
    )
    .sort((a, b) => String(a.position).localeCompare(String(b.position)))
}

export function filterEmergencyAircraft(aircraftData) {
  if (!aircraftData || typeof aircraftData !== 'object' || Array.isArray(aircraftData)) {
    throw new Error('The 24data aircraft response was not an aircraft object.')
  }
  return Object.entries(aircraftData)
    .filter(([, aircraft]) => aircraft?.isEmergencyOccuring === true)
    .sort(([callsignA], [callsignB]) => callsignA.localeCompare(callsignB))
}

export function searchAircraft(aircraftData, query) {
  if (!aircraftData || typeof aircraftData !== 'object' || Array.isArray(aircraftData)) {
    throw new Error('The 24data aircraft response was not an aircraft object.')
  }
  const searchTerm = query.trim().toUpperCase()
  return Object.entries(aircraftData)
    .filter(([callsign]) => callsign.toUpperCase().includes(searchTerm))
    .map(([callsign, aircraft]) => [callsign.toUpperCase(), aircraft])
    .sort(([callsignA], [callsignB]) => callsignA.localeCompare(callsignB))
}
