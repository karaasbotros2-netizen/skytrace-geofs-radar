import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { normalizeRestrictedWord } from './moderation.js'

export function createConfigStore(filePath) {
  let writeQueue = Promise.resolve()

  async function readConfig() {
    try {
      const config = JSON.parse(await readFile(filePath, 'utf8'))
      if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new Error('SentiBot configuration must be a JSON object.')
      }
      return config
    } catch (error) {
      if (error.code === 'ENOENT') return {}
      throw error
    }
  }

  function updateConfig(update) {
    const operation = writeQueue.then(async () => {
      const config = await readConfig()
      update(config)
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, `${JSON.stringify(config, null, 2)}\n`)
    })
    writeQueue = operation.catch(() => {})
    return operation
  }

  return {
    async getGuild(guildId) {
      const config = await readConfig()
      return config[guildId] ?? { forbiddenWords: [] }
    },

    async setWelcome(guildId, welcomeChannelId, starterRoleId) {
      return updateConfig((config) => {
        config[guildId] ??= { forbiddenWords: [] }
        config[guildId].welcomeChannelId = welcomeChannelId
        config[guildId].starterRoleId = starterRoleId
      })
    },

    async addForbiddenWord(guildId, value) {
      const word = normalizeRestrictedWord(value)
      let added = false
      await updateConfig((config) => {
        config[guildId] ??= { forbiddenWords: [] }
        config[guildId].forbiddenWords ??= []
        if (!config[guildId].forbiddenWords.includes(word)) {
          config[guildId].forbiddenWords.push(word)
          added = true
        }
      })
      return added
    },

    async removeForbiddenWord(guildId, value) {
      const word = normalizeRestrictedWord(value)
      let removed = false
      await updateConfig((config) => {
        const guild = config[guildId]
        if (!guild?.forbiddenWords) return
        const remainingWords = guild.forbiddenWords.filter((item) => item !== word)
        removed = remainingWords.length !== guild.forbiddenWords.length
        guild.forbiddenWords = remainingWords
      })
      return removed
    },
  }
}
