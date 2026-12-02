import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export function reactionKey(emoji) {
  if (typeof emoji === 'string') {
    const customEmoji = emoji.match(/^<a?:[^:]+:(\d+)>$/)
    return customEmoji ? `id:${customEmoji[1]}` : `name:${emoji}`
  }
  return emoji.id ? `id:${emoji.id}` : `name:${emoji.name}`
}

export function createReactionRoleStore(filePath) {
  async function readMappings() {
    try {
      const contents = await readFile(filePath, 'utf8')
      const mappings = JSON.parse(contents)
      if (!Array.isArray(mappings)) throw new Error('Reaction-role data must be a JSON array.')
      return mappings
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }

  async function writeMappings(mappings) {
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, `${JSON.stringify(mappings, null, 2)}\n`)
  }

  return {
    async find(guildId, messageId, emoji) {
      const key = reactionKey(emoji)
      const mappings = await readMappings()
      return mappings.find((mapping) => mapping.guildId === guildId
        && mapping.messageId === messageId
        && reactionKey(mapping.emoji) === key)
    },

    async add(mapping) {
      const mappings = await readMappings()
      const existing = mappings.find((item) => item.guildId === mapping.guildId
        && item.messageId === mapping.messageId
        && reactionKey(item.emoji) === reactionKey(mapping.emoji))
      if (existing) {
        if (existing.roleId === mapping.roleId) return false
        throw new Error('That reaction already grants a different role on this message.')
      }
      mappings.push(mapping)
      await writeMappings(mappings)
      return true
    },

    async remove(guildId, messageId, emoji) {
      const key = reactionKey(emoji)
      const mappings = await readMappings()
      const remaining = mappings.filter((mapping) => !(mapping.guildId === guildId
        && mapping.messageId === messageId
        && reactionKey(mapping.emoji) === key))
      if (remaining.length === mappings.length) return false
      await writeMappings(remaining)
      return true
    },
  }
}
