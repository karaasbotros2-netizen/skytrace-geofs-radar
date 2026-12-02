import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import dotenv from 'dotenv'
import {
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  Partials,
  PermissionFlagsBits,
  REST,
  Routes,
} from 'discord.js'
import { commands } from './commands.js'
import { reactionRoleOptions } from './reaction-role-config.js'
import { createReactionRoleStore, reactionKey } from './reaction-role-store.js'
import { getAtis, getControllers } from './24data.js'

const DIRECTORY = dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: join(DIRECTORY, '.env') })

const token = process.env.DISCORD_BOT_TOKEN
if (!token) throw new Error('DISCORD_BOT_TOKEN is required. Add it to united-bot/.env.')

const store = createReactionRoleStore(join(DIRECTORY, 'data', 'reaction-roles.json'))
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User],
})
const rest = new REST({ version: '10' }).setToken(token)

class UserFacingError extends Error {}

function normalizeAirport(interaction) {
  const value = interaction.options.getString('airport')
  if (!value) return null
  const airport = value.trim().toUpperCase()
  if (!/^[A-Z]{4}$/.test(airport)) {
    throw new UserFacingError('Airport must be a four-letter ICAO code, for example `ISAU`.')
  }
  return airport
}

function truncate(value, length) {
  if (value.length <= length) return value
  return `${value.slice(0, length - 1)}…`
}

async function handleAtisCommand(interaction) {
  const airport = normalizeAirport(interaction)
  await interaction.deferReply()
  const atisEntries = await getAtis()
  if (!Array.isArray(atisEntries)) throw new Error('The 24data ATIS response was not an array.')

  if (airport) {
    const entry = atisEntries.find((item) => item.airport?.toUpperCase() === airport)
    if (!entry) throw new UserFacingError(`No ATIS information is available for **${airport}**.`)
    const embed = new EmbedBuilder()
      .setColor(0x0033a0)
      .setTitle(`${airport} ATIS — Information ${entry.letter ?? '?'}`)
      .setDescription(truncate(entry.content || 'No ATIS text is available.', 4000))
      .setFooter({ text: entry.editor ? `Last updated by ${entry.editor}` : 'ATIS editor unavailable' })
    await interaction.editReply({ embeds: [embed] })
    return
  }

  const embed = new EmbedBuilder()
    .setColor(0x0033a0)
    .setTitle('ATC 24 ATIS Summary')
    .setDescription(
      atisEntries.length
        ? atisEntries
            .sort((a, b) => String(a.airport).localeCompare(String(b.airport)))
            .slice(0, 25)
            .map((entry) => `**${entry.airport}** — ${entry.letter ?? '?'}`)
            .join('\n')
        : 'No ATIS information is currently available.',
    )
  await interaction.editReply({ embeds: [embed] })
}

async function handleControllerCommand(interaction) {
  const airport = normalizeAirport(interaction)
  await interaction.deferReply()
  const positions = await getControllers()
  if (!Array.isArray(positions)) throw new Error('The 24data controllers response was not an array.')

  let filtered = positions
  if (airport) {
    filtered = positions.filter((item) => item.airport?.toUpperCase() === airport)
    if (!filtered.length) throw new UserFacingError(`No ATC positions are available for **${airport}**.`)
  }

  const lines = filtered
    .sort((a, b) => String(a.airport).localeCompare(String(b.airport)) || String(a.position).localeCompare(String(b.position)))
    .slice(0, 25)
    .map((item) => {
      const holder = item.holder ? `**${item.holder}**` : '_Unoccupied_'
      const queue = Array.isArray(item.queue) && item.queue.length
        ? ` | Queue: ${item.queue.map((name, index) => `${index + 1}. ${name}`).join(', ')}`
        : ''
      return `**${item.airport} ${item.position}** — ${holder}${queue}`
    })

  const embed = new EmbedBuilder()
    .setColor(0x0033a0)
    .setTitle(airport ? `${airport} ATC Positions` : 'ATC 24 Controller Summary')
    .setDescription(lines.length ? lines.join('\n') : 'No ATC positions are currently available.')
  await interaction.editReply({ embeds: [embed] })
}

function normalizeEmojiInput(value) {
  if (typeof value !== 'string') {
    throw new UserFacingError('Each configured role needs a Unicode emoji or custom server emoji.')
  }
  const emoji = value.trim()
  if (!emoji || (emoji.includes(':') && !/^<a?:[^:]+:\d+>$/.test(emoji))) {
    throw new UserFacingError('Each configured role needs a valid Unicode emoji or custom server emoji.')
  }
  return emoji
}

async function handleReactionRoleCommand(interaction) {
  if (!interaction.inGuild()) throw new UserFacingError('This command can only be used in a server.')
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    throw new UserFacingError('You need the **Manage Server** permission to post the reaction-role board.')
  }
  if (!reactionRoleOptions.length) {
    throw new UserFacingError('The role board is not configured yet. Add role IDs and emoji choices to united-bot/reaction-role-config.js first.')
  }
  if (reactionRoleOptions.length > 20) {
    throw new UserFacingError('The reaction-role board can contain at most 20 roles.')
  }

  const channel = interaction.channel
  if (!channel?.isTextBased() || !channel.isSendable()) {
    throw new UserFacingError('Use this command in a text channel where the bot can post.')
  }
  const botMember = interaction.guild.members.me ?? await interaction.guild.members.fetchMe()
  const channelPermissions = channel.permissionsFor(botMember)
  const requiredChannelPermissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AddReactions,
  ]
  if (!channelPermissions?.has(requiredChannelPermissions)) {
    throw new UserFacingError('I need View Channel, Send Messages, Embed Links, Read Message History, and Add Reactions in this channel.')
  }

  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    throw new UserFacingError('I need the **Manage Roles** permission to assign reaction roles.')
  }

  const options = reactionRoleOptions.map((option) => {
    if (typeof option.roleName !== 'string' || !option.roleName.trim()) {
      throw new UserFacingError('Each configured role needs a role name.')
    }
    const matches = interaction.guild.roles.cache.filter((role) => role.name === option.roleName)
    if (matches.size === 0) {
      throw new UserFacingError(`The configured role **${option.roleName}** was not found in this server.`)
    }
    if (matches.size > 1) {
      throw new UserFacingError(`More than one role is named **${option.roleName}**. Please use a unique role name.`)
    }
    const role = matches.first()
    if (role.id === interaction.guildId || role.managed) {
      throw new UserFacingError(`The configured role **${role.name}** cannot be assigned by this bot.`)
    }
    if (role.position >= botMember.roles.highest.position) {
      throw new UserFacingError(`Move my bot role above **${role.name}** before posting the board.`)
    }
    return { ...option, emoji: normalizeEmojiInput(option.emoji), role }
  })

  const emojiKeys = options.map((option) => reactionKey(option.emoji))
  if (new Set(emojiKeys).size !== emojiKeys.length) {
    throw new UserFacingError('Each role on the board must use a different emoji.')
  }
  if (new Set(options.map((option) => option.role.id)).size !== options.length) {
    throw new UserFacingError('Each role can only appear once on the board.')
  }

  await interaction.deferReply({ ephemeral: true })
  const embed = new EmbedBuilder()
    .setColor(0x0033a0)
    .setTitle('United Airlines PTFS | Choose your roles')
    .setDescription([
      'React with an emoji below to get the matching role. Remove your reaction to remove the role.',
      '',
      ...options.map(({ emoji, role }) => `${emoji}  <@&${role.id}>`),
    ].join('\n'))

  let message
  const addedMappings = []
  try {
    message = await channel.send({ embeds: [embed] })
    for (const option of options) {
      const mapping = {
        guildId: interaction.guildId,
        channelId: channel.id,
        messageId: message.id,
        emoji: option.emoji,
        roleId: option.role.id,
      }
      const added = await store.add(mapping)
      if (!added) throw new Error('A new reaction-role board unexpectedly had duplicate mappings.')
      addedMappings.push(mapping)
      await message.react(option.emoji)
    }
  } catch (error) {
    for (const mapping of addedMappings) {
      try {
        await store.remove(mapping.guildId, mapping.messageId, mapping.emoji)
      } catch (cleanupError) {
        console.error('Failed to clean up an incomplete reaction-role board mapping:', cleanupError)
      }
    }
    if (message) {
      try {
        await message.delete()
      } catch (cleanupError) {
        console.error('Failed to delete an incomplete reaction-role board:', cleanupError)
      }
    }
    throw error
  }
  await interaction.editReply(`Reaction-role board posted in ${channel}.`)
}

async function updateRoleForReaction(reaction, user, action) {
  if (user.bot) return
  if (reaction.partial) await reaction.fetch()
  if (reaction.message.partial) await reaction.message.fetch()

  const guildId = reaction.message.guildId
  if (!guildId) return
  const mapping = await store.find(guildId, reaction.message.id, reaction.emoji)
  if (!mapping) return

  const guild = reaction.message.guild
  const member = await guild.members.fetch(user.id)
  if (action === 'add') {
    await member.roles.add(mapping.roleId, 'United Airlines PTFS reaction role')
  } else {
    await member.roles.remove(mapping.roleId, 'United Airlines PTFS reaction role')
  }
}

client.once('ready', async (readyClient) => {
  try {
    await rest.put(Routes.applicationCommands(readyClient.user.id), { body: commands })
    console.log(`United Airlines PTFS bot logged in as ${readyClient.user.tag}; reaction-role command registered.`)
  } catch (error) {
    console.error('Failed to register United Airlines reaction-role command:', error)
    process.exitCode = 1
    await client.destroy()
  }
})

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return

  try {
    if (interaction.commandName === 'reaction-role') await handleReactionRoleCommand(interaction)
    else if (interaction.commandName === 'atis') await handleAtisCommand(interaction)
    else if (interaction.commandName === 'controller') await handleControllerCommand(interaction)
  } catch (error) {
    const userFacing = error instanceof UserFacingError
    if (!userFacing) console.error(`/${interaction.commandName} command failed:`, error)
    const response = {
      content: userFacing ? error.message : 'The command failed. Check the bot permissions and try again.',
      ephemeral: true,
    }
    try {
      if (interaction.deferred) await interaction.editReply(response)
      else if (interaction.replied) await interaction.followUp(response)
      else await interaction.reply(response)
    } catch (replyError) {
      console.error('Failed to respond to /reaction-role:', replyError)
    }
  }
})

client.on('messageReactionAdd', (reaction, user) => {
  updateRoleForReaction(reaction, user, 'add').catch((error) => {
    console.error('Failed to grant a reaction role:', error)
  })
})

client.on('messageReactionRemove', (reaction, user) => {
  updateRoleForReaction(reaction, user, 'remove').catch((error) => {
    console.error('Failed to remove a reaction role:', error)
  })
})

client.login(token).catch((error) => {
  console.error('United Airlines Discord login failed:', error)
  process.exitCode = 1
})
