const FLIGHT_PLAN_SOCKET = 'wss://24data.ptfs.app/wss'
const MAX_STORED_PLANS = 100

export function filterFlightPlans(entries, callsign) {
  const searchTerm = callsign?.trim().toUpperCase()
  return entries.filter(({ plan }) =>
    !searchTerm
    || [plan.callsign, plan.realcallsign]
      .some((value) => typeof value === 'string' && value.toUpperCase().includes(searchTerm)),
  )
}

export function createFlightPlanFeed({ WebSocketImpl = globalThis.WebSocket, logger = console } = {}) {
  const entries = []
  let socket
  let reconnectTimer
  let reconnectDelay = 1_000
  let stopped = true

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      connect()
    }, reconnectDelay)
    reconnectTimer.unref?.()
    reconnectDelay = Math.min(reconnectDelay * 2, 30_000)
  }

  function recordMessage(rawData) {
    let message
    try {
      const text = typeof rawData === 'string'
        ? rawData
        : Buffer.isBuffer(rawData)
          ? rawData.toString('utf8')
          : null
      if (text === null) throw new Error('Unexpected WebSocket message format.')
      message = JSON.parse(text)
    } catch (error) {
      logger.error('Could not parse a 24data WebSocket message:', error)
      return
    }

    if (message.t !== 'FLIGHT_PLAN' && message.t !== 'EVENT_FLIGHT_PLAN') return
    if (!message.d || typeof message.d !== 'object' || typeof message.d.callsign !== 'string') {
      logger.error('Received an invalid flight-plan event from 24data.')
      return
    }

    entries.unshift({
      server: message.t === 'EVENT_FLIGHT_PLAN' ? 'Event' : 'Main',
      receivedAt: typeof message.s === 'string' ? message.s : null,
      plan: message.d,
    })
    if (entries.length > MAX_STORED_PLANS) entries.length = MAX_STORED_PLANS
  }

  function connect() {
    if (stopped) return
    try {
      const currentSocket = new WebSocketImpl(FLIGHT_PLAN_SOCKET)
      socket = currentSocket
      currentSocket.addEventListener('open', () => {
        reconnectDelay = 1_000
        logger.info('Connected to the 24data flight-plan WebSocket.')
      })
      currentSocket.addEventListener('message', (event) => {
        recordMessage(event.data)
      })
      currentSocket.addEventListener('error', (error) => {
        logger.error('24data flight-plan WebSocket error:', error)
        currentSocket.close()
      })
      currentSocket.addEventListener('close', () => {
        if (socket === currentSocket) socket = undefined
        scheduleReconnect()
      })
    } catch (error) {
      logger.error('Could not connect to the 24data flight-plan WebSocket:', error)
      scheduleReconnect()
    }
  }

  return {
    start() {
      if (!stopped) return
      stopped = false
      connect()
    },
    stop() {
      stopped = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = undefined
      socket?.close()
      socket = undefined
    },
    getRecent(callsign) {
      return filterFlightPlans(entries, callsign)
    },
  }
}
