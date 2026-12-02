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
