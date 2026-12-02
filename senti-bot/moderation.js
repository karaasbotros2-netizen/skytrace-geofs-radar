export const SPAM_WINDOW_MS = 5_000
export const SPAM_MESSAGE_LIMIT = 5
export const SPAM_TIMEOUT_MS = 60_000
export const AUTOMOD_WARNING_TTL_MS = 5_000

export function scheduleWarningDeletion(message, schedule = setTimeout) {
  return schedule(() => {
    message.delete().catch((error) => {
      if (String(error?.code) !== '10008') {
        console.error('Failed to delete SentiBot automod warning:', error)
      }
    })
  }, AUTOMOD_WARNING_TTL_MS)
}

function normalizeText(value) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

export function normalizeRestrictedWord(value) {
  if (typeof value !== 'string') throw new TypeError('Restricted words must be strings.')
  const word = normalizeText(value.trim())
  if (!word || word.length > 50 || !/[\p{L}\p{N}]/u.test(word)) {
    throw new TypeError('A restricted word must contain 1–50 characters and at least one letter or number.')
  }
  return word
}

export function findRestrictedWord(message, words) {
  const normalizedMessage = normalizeText(message)
  return words.find((word) => {
    const escapedWord = normalizeRestrictedWord(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^\\p{L}\\p{N}_])${escapedWord}(?=$|[^\\p{L}\\p{N}_])`, 'u').test(normalizedMessage)
  })
}

export function createSpamTracker({
  windowMs = SPAM_WINDOW_MS,
  messageLimit = SPAM_MESSAGE_LIMIT,
  cleanupIntervalMs = 60_000,
} = {}) {
  const messagesByUser = new Map()
  let lastCleanup = 0

  return {
    record(guildId, userId, now = Date.now()) {
      if (now - lastCleanup >= cleanupIntervalMs) {
        for (const [key, timestamps] of messagesByUser) {
          if (!timestamps.length || now - timestamps.at(-1) > windowMs) messagesByUser.delete(key)
        }
        lastCleanup = now
      }

      const key = `${guildId}:${userId}`
      const timestamps = (messagesByUser.get(key) ?? []).filter((timestamp) => now - timestamp < windowMs)
      timestamps.push(now)
      if (timestamps.length >= messageLimit) {
        messagesByUser.delete(key)
        return true
      }
      messagesByUser.set(key, timestamps)
      return false
    },
  }
}
