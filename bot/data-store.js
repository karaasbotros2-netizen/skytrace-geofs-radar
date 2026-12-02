import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const ACTIVITY_COOLDOWN_MS = 5 * 60 * 1000
export const FIRST_CLASS_COST = 100

function createEmptyState() {
  return { users: {}, flights: [] }
}

export function createDataStore(filePath = join(process.cwd(), 'data', 'bot-data.json')) {
  let writeQueue = Promise.resolve()

  async function readState() {
    try {
      return JSON.parse(await readFile(filePath, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return createEmptyState()
      throw error
    }
  }

  function updateState(update) {
    const operation = writeQueue.then(async () => {
      const state = await readState()
      const result = await update(state)
      await mkdir(dirname(filePath), { recursive: true })
      const temporaryPath = `${filePath}.tmp`
      await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
      await rename(temporaryPath, filePath)
      return result
    })
    writeQueue = operation.catch(() => {})
    return operation
  }

  return {
    async getPoints(guildId, userId) {
      await writeQueue
      const state = await readState()
      return state.users[`${guildId}:${userId}`]?.points ?? 0
    },

    awardActivity(guildId, userId, now = Date.now()) {
      return updateState((state) => {
        const key = `${guildId}:${userId}`
        const user = state.users[key] ?? { points: 0, lastActivityAt: 0 }
        if (now - user.lastActivityAt < ACTIVITY_COOLDOWN_MS) return false

        user.points += 1
        user.lastActivityAt = now
        state.users[key] = user
        return true
      })
    },

    redeemFirstClass(guildId, userId) {
      return updateState((state) => {
        const user = state.users[`${guildId}:${userId}`] ?? { points: 0, lastActivityAt: 0 }
        if (user.points < FIRST_CLASS_COST) return false

        user.points -= FIRST_CLASS_COST
        state.users[`${guildId}:${userId}`] = user
        return true
      })
    },

    addFlight(flight) {
      return updateState((state) => {
        state.flights.push(flight)
      })
    },
  }
}
