import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import {
  Client,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
} from 'discord.js'
import { commands } from './commands.js'
import { createCommandAuditor } from './audit-log.js'
import { createDataStore, FIRST_CLASS_COST } from './data-store.js'
import { flightEmbed, lufthansaEmbed } from './embeds.js'
import { startDashboardServer } from './dashboard-server.js'
import {
  editBotProfile,
  MAX_PROFILE_IMAGE_BYTES,
  normalizeBotName,
  ProfileInputError,
  ProfileUpdateError,
  setGuildNickname,
} from './profile.js'

dotenv.config({ path: fileURLToPath(new URL('./.env', import.meta.url)) })

const token = process.env.DISCORD_BOT_TOKEN
if (!token) throw new Error('DISCORD_BOT_TOKEN is required. Add it to bot/.env.')

const store = createDataStore()
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
})
const rest = new REST({ version: '10' }).setToken(token)
const sendCommandAudit = createCommandAuditor(client)

class UserFacingError extends Error {}

function hasPermission(interaction, permission) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    || interaction.memberPermissions?.has(permission)
}

function requirePermission(interaction, permission, label) {
  if (!hasPermission(interaction, permission)) {
    throw new UserFacingError(`You need the **${label}** permission to use this command.`)
  }
}

function suggestCommandFailureFix(error, userFacing) {
  const code = String(error?.code ?? error?.rawError?.code ?? error?.status ?? '')
  if (code === '50013') {
    return 'Grant the bot the required Discord permission and make sure its role is above any roles it needs to manage.'
  }
  if (code === '50001') {
    return 'Give the bot access to this server and the channel used by the command.'
  }
  if (code === '10003' || code === '10008' || code === '10011') {
    return 'Check that the target channel, message, or role still exists and that the bot can access it.'
  }
  if (code === '10007' || code === '10013') {
    return 'Check that the selected user is valid and, for member actions, still belongs to this server.'
  }
  if (code === '429' || error?.status === 429) {
    return 'Discord rate-limited the bot. Wait briefly, then try the command again.'
  }

  if (!userFacing) {
    return 'Check the bot permissions and command target, then review the bot process logs for the full diagnostic before retrying.'
  }

  const message = error instanceof Error ? error.message : ''
  if (/you need .* permission/i.test(message)) {
    return 'Have a server administrator grant the command user the permission named in the error, or run it as a member who already has that permission.'
  }
  if (/first-class upgrade costs|currently have .* points/i.test(message)) {
    return 'Earn enough activity points to meet the reward cost, then run /redeem again.'
  }
  return 'Correct the input or requirement described in the error details, then run the command again.'
}

async function downloadProfilePicture(attachment) {
  const contentType = attachment.contentType?.split(';', 1)[0].toLowerCase()
  const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
  if (!contentType || !allowedTypes.has(contentType)) {
    throw new UserFacingError('Attach a PNG, JPEG, WebP, or GIF image.')
  }
  if (attachment.size > MAX_PROFILE_IMAGE_BYTES) {
    throw new UserFacingError('The profile picture must be smaller than 8 MB.')
  }

  const imageUrl = new URL(attachment.url)
  if (imageUrl.protocol !== 'https:' || !['cdn.discordapp.com', 'media.discordapp.net'].includes(imageUrl.hostname)) {
    throw new UserFacingError('The attached image must be hosted by Discord.')
  }

  const response = await fetch(imageUrl, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new UserFacingError('Could not download the attached profile picture from Discord.')
  const image = Buffer.from(await response.arrayBuffer())
  if (image.length === 0 || image.length > MAX_PROFILE_IMAGE_BYTES) {
    throw new UserFacingError('The profile picture must be smaller than 8 MB.')
  }
  return image
}

function parseIsoDateTime(value, label) {
  const hasTimezone = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  const timestamp = Date.parse(value)
  if (!hasTimezone || Number.isNaN(timestamp)) {
    throw new UserFacingError(`${label} must be a valid ISO date/time with a timezone, such as \`2026-12-01T18:00Z\`.`)
  }
  return new Date(timestamp).toISOString()
}

async function handleCommand(interaction) {
  const reason = interaction.options.getString('reason') || 'No reason provided.'

  switch (interaction.commandName) {
    case 'kick': {
      requirePermission(interaction, PermissionFlagsBits.KickMembers, 'Kick Members')
      const user = interaction.options.getUser('user', true)
      const member = await interaction.guild.members.fetch(user.id)
      await member.kick(reason)
      return interaction.reply({ embeds: [lufthansaEmbed('Member kicked', `${user} was kicked.\n**Reason:** ${reason}`)], ephemeral: true })
    }
    case 'ban': {
      requirePermission(interaction, PermissionFlagsBits.BanMembers, 'Ban Members')
      const user = interaction.options.getUser('user', true)
      await interaction.guild.members.ban(user.id, { reason })
      return interaction.reply({ embeds: [lufthansaEmbed('Member banned', `${user} was banned.\n**Reason:** ${reason}`)], ephemeral: true })
    }
    case 'timeout': {
      requirePermission(interaction, PermissionFlagsBits.ModerateMembers, 'Moderate Members')
      const user = interaction.options.getUser('user', true)
      const minutes = interaction.options.getInteger('minutes', true)
      const member = await interaction.guild.members.fetch(user.id)
      await member.timeout(minutes * 60 * 1000, reason)
      return interaction.reply({ embeds: [lufthansaEmbed('Member timed out', `${user} was timed out for **${minutes} minutes**.\n**Reason:** ${reason}`)], ephemeral: true })
    }
    case 'announce': {
      requirePermission(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server')
      const message = interaction.options.getString('message', true)
      const channel = interaction.options.getChannel('channel', true)
      if (!channel.isTextBased() || !channel.isSendable()) {
        throw new UserFacingError('Choose a text channel where the bot can send messages.')
      }
      await channel.send({ embeds: [lufthansaEmbed('Announcement', message)] })
      return interaction.reply({ embeds: [lufthansaEmbed('Announcement sent', `Your announcement was posted in ${channel}.`)], ephemeral: true })
    }
    case 'schedflight': {
      requirePermission(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server')
      const departureTime = parseIsoDateTime(interaction.options.getString('departure_time', true), 'Departure time')
      const boardingTime = parseIsoDateTime(interaction.options.getString('boarding_time', true), 'Boarding time')
      if (Date.parse(boardingTime) > Date.parse(departureTime)) {
        throw new UserFacingError('Boarding time must be at or before departure time.')
      }

      const departure = interaction.options.getString('departure_icao', true).toUpperCase()
      const arrival = interaction.options.getString('arrival_icao', true).toUpperCase()
      if (!/^[A-Z]{4}$/.test(departure) || !/^[A-Z]{4}$/.test(arrival)) {
        throw new UserFacingError('Departure and arrival must be four-letter ICAO airport codes.')
      }
      const flight = {
        id: randomUUID(),
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        callsign: interaction.options.getString('callsign', true).trim(),
        departure,
        arrival,
        aircraft: interaction.options.getString('aircraft', true).trim(),
        departureTime,
        boardingTime,
        flightTime: interaction.options.getString('flight_time', true).trim(),
        notes: interaction.options.getString('notes')?.trim() || '',
        createdAt: new Date().toISOString(),
      }
      await store.addFlight(flight)
      await interaction.channel.send({ embeds: [flightEmbed(flight)] })
      return interaction.reply({ embeds: [lufthansaEmbed('Flight scheduled', `**${flight.callsign}** (${departure} → ${arrival}) has been saved and announced.`)], ephemeral: true })
    }
    case 'points': {
      const user = interaction.options.getUser('user') || interaction.user
      const points = await store.getPoints(interaction.guildId, user.id)
      return interaction.reply({ embeds: [lufthansaEmbed('Activity points', `${user} has **${points} point${points === 1 ? '' : 's'}**.`)], ephemeral: true })
    }
    case 'redeem': {
      const redeemed = await store.redeemFirstClass(interaction.guildId, interaction.user.id)
      if (!redeemed) {
        const points = await store.getPoints(interaction.guildId, interaction.user.id)
        throw new UserFacingError(`A first-class upgrade costs **${FIRST_CLASS_COST} points**. You currently have **${points}**.`)
      }
      return interaction.reply({ embeds: [lufthansaEmbed('Reward redeemed', 'Your first-class upgrade has been redeemed. An administrator can coordinate the PTFS perk with you.')], ephemeral: true })
    }
    case 'profile': {
      requirePermission(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server')
      const picture = interaction.options.getAttachment('picture', true)
      const avatar = await downloadProfilePicture(picture)
      const updatedUser = await editBotProfile(client, { avatar })
      const embed = lufthansaEmbed('Profile picture updated', 'The bot profile picture was changed successfully.')
        .setThumbnail(updatedUser.displayAvatarURL({ extension: 'png', size: 256 }))
      return interaction.reply({ embeds: [embed], ephemeral: true })
    }
    case 'name': {
      requirePermission(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server')
      let username
      try {
        username = normalizeBotName(interaction.options.getString('name', true))
      } catch (error) {
        if (error instanceof ProfileInputError) throw new UserFacingError(error.message)
        throw error
      }
      let botMember
      try {
        botMember = await setGuildNickname(
          interaction.guild,
          username,
          `Server nickname changed by ${interaction.user.tag}`,
        )
      } catch (error) {
        console.error('Failed to change the bot server nickname:', error)
        if (error?.code === 50013) {
          throw new UserFacingError('Discord denied the nickname change. Ensure the bot has the **Change Nickname** permission.')
        }
        throw error
      }
      return interaction.reply({
        embeds: [lufthansaEmbed('Server nickname updated', `The bot is now displayed as **${botMember.nickname}** in this server. Its global username is unchanged.`)],
        ephemeral: true,
      })
    }
    default:
      throw new UserFacingError('That command is not available.')
  }
}

client.once('ready', async (readyClient) => {
  try {
    await rest.put(Routes.applicationCommands(readyClient.user.id), { body: commands })
    console.log(`Logged in as ${readyClient.user.tag}; slash commands registered globally.`)
  } catch (error) {
    console.error('Failed to register slash commands:', error)
    process.exitCode = 1
    await client.destroy()
    return
  }

  try {
    const dashboard = await startDashboardServer(readyClient)
    console.log(`Bot profile dashboard: ${dashboard.url}`)
  } catch (error) {
    console.error('Failed to start the bot profile dashboard:', error)
  }
})

client.on('messageCreate', (message) => {
  if (!message.guildId || message.author.bot || message.webhookId) return
  store.awardActivity(message.guildId, message.author.id).catch((error) => {
    console.error('Failed to save activity points:', error)
  })
})

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return

  let succeeded = false
  let failure
  try {
    if (!interaction.inGuild()) throw new UserFacingError('This command can only be used in a server.')
    await handleCommand(interaction)
    succeeded = true
  } catch (error) {
    const userFacing = error instanceof UserFacingError
      || error instanceof ProfileInputError
      || error instanceof ProfileUpdateError
    failure = {
      details: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      code: error?.code ?? error?.rawError?.code ?? error?.status,
      fix: suggestCommandFailureFix(error, userFacing),
    }
    if (!userFacing) console.error(`/${interaction.commandName} failed:`, error)
    const embed = lufthansaEmbed(
      userFacing ? 'Unable to complete command' : 'Something went wrong',
      userFacing ? error.message : 'The command failed. Please try again or contact a server administrator.',
    )
    const response = { embeds: [embed], ephemeral: true }
    try {
      if (interaction.replied || interaction.deferred) await interaction.followUp(response)
      else await interaction.reply(response)
    } catch (replyError) {
      console.error(`Failed to respond to /${interaction.commandName}:`, replyError)
    }
  }
  await sendCommandAudit(interaction, succeeded, failure)
})

client.login(token).catch((error) => {
  console.error('Discord login failed:', error)
  process.exitCode = 1
})
