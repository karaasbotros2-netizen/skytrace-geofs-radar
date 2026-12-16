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
import {
  filterEmergencyAircraft,
  filterQueuedPositions,
  getAircraft,
  getAtis,
  getControllerStatus,
  getControllers,
  searchAircraft,
} from './24data.js'
import { createFlightBoardStore } from './flight-board-store.js'
import { createFlightPlanFeed } from './flight-plan-feed.js'
import { createFlightStore } from './flight-store.js'
import { createFlightBookingApi } from './flight-booking-api.js'

const DIRECTORY = dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: join(DIRECTORY, '.env') })

const token = process.env.DISCORD_BOT_TOKEN
if (!token) throw new Error('DISCORD_BOT_TOKEN is required. Add it to united-bot/.env.')

const store = createReactionRoleStore(join(DIRECTORY, 'data', 'reaction-roles.json'))
const flightBoardStore = createFlightBoardStore(join(DIRECTORY, 'data', 'flight-boards.json'))
const flightStore = createFlightStore(
  join(DIRECTORY, 'data', 'event-flights.sqlite'),
  { legacyFilePath: join(DIRECTORY, 'data', 'event-flights.json') },
)
const flightPlanFeed = createFlightPlanFeed()
const bookingGuildId = process.env.FLIGHT_BOOKING_GUILD_ID
const bookingAllowedOrigin = process.env.FLIGHT_BOOKING_ALLOWED_ORIGIN
if (Boolean(bookingGuildId) !== Boolean(bookingAllowedOrigin)) {
  throw new Error('Set both FLIGHT_BOOKING_GUILD_ID and FLIGHT_BOOKING_ALLOWED_ORIGIN to enable website bookings.')
}
const bookingApiPort = Number(process.env.PORT ?? process.env.FLIGHT_BOOKING_API_PORT ?? 8787)
if (!Number.isInteger(bookingApiPort) || bookingApiPort < 0 || bookingApiPort > 65535) {
  throw new Error('FLIGHT_BOOKING_API_PORT must be an integer between 0 and 65535.')
}
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User],
})
const bookingApi = bookingGuildId
  ? createFlightBookingApi({
    store: flightStore,
    client,
    guildId: bookingGuildId,
    allowedOrigin: bookingAllowedOrigin,
    host: process.env.FLIGHT_BOOKING_API_HOST || '127.0.0.1',
    port: bookingApiPort,
  })
  : null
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

const FLIGHT_OPTION_FIELDS = [
  ['flight-at', 'flightAt'],
  ['departure', 'departure'],
  ['boarding-time', 'boardingTime'],
  ['departure-time', 'departureTime'],
  ['arrival', 'arrival'],
  ['aircraft', 'aircraft'],
  ['flight-number', 'flightNumber'],
  ['eft', 'eft'],
  ['captain', 'captain'],
  ['first-officer', 'firstOfficer'],
  ['ground-crew', 'groundCrew'],
  ['atc', 'atc'],
  ['flight-attendants', 'flightAttendants'],
  ['game', 'game'],
]

function validateFlightAt(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new UserFacingError('Flight At must be a UTC date and time like `2026-12-03T18:00`.')
  }
  const date = new Date(`${value}:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 16) !== value) {
    throw new UserFacingError('Flight At must be a real UTC date and time like `2026-12-03T18:00`.')
  }
}

function validateClockTime(value, label) {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    throw new UserFacingError(`${label} must use 24-hour UTC time in HH:MM format.`)
  }
}

function getFlightDetails(interaction, { required }) {
  const details = {}
  for (const [option, field] of FLIGHT_OPTION_FIELDS) {
    const value = interaction.options.getString(option)
    if (value !== null) details[field] = value.trim()
  }
  if (required) {
    for (const [option, field] of FLIGHT_OPTION_FIELDS) {
      if (!details[field]) throw new UserFacingError(`The ${option} field cannot be empty.`)
    }
  }

  if (details.flightAt) validateFlightAt(details.flightAt)
  if (details.boardingTime) validateClockTime(details.boardingTime, 'Boarding time')
  if (details.departureTime) validateClockTime(details.departureTime, 'Departure time')
  if (details.eft && !/^\d{2}:[0-5]\d$/.test(details.eft)) {
    throw new UserFacingError('EFT must use duration format `HH:MM`, for example `02:35`.')
  }
  return details
}

function createEventFlightEmbed(flight) {
  const fields = [
    { name: 'Departing Destination', value: flight.departure },
    { name: 'Boarding time', value: `${flight.boardingTime} UTC` },
    { name: 'Departure time', value: `${flight.departureTime} UTC` },
    { name: 'Arrival Destination', value: flight.arrival },
    { name: 'Aircraft Type', value: flight.aircraft },
    { name: 'Flight Number', value: flight.flightNumber },
    { name: 'EFT', value: flight.eft },
    { name: 'CPT | CAPTAIN', value: flight.captain },
    { name: 'FO | First Officer', value: flight.firstOfficer },
    { name: 'Ground Crew', value: flight.groundCrew },
    { name: 'ATC', value: flight.atc },
    { name: 'Flight Attendants', value: flight.flightAttendants },
    { name: 'Game', value: flight.game },
  ].filter((field) => field.value)
  const eventTime = Math.floor(new Date(`${flight.flightAt}:00Z`).getTime() / 1000)
  return new EmbedBuilder()
    .setColor(flight.status === 'cancelled' ? 0xd71920 : 0x0033a0)
    .setTitle(`${flight.status === 'cancelled' ? 'CANCELLED — ' : ''}United Airlines PTFS | ${flight.flightNumber}`)
    .setDescription(`Flight At: <t:${eventTime}:F> UTC`)
    .addFields(fields)
    .setTimestamp(new Date())
}

function requireFlightManager(interaction) {
  if (!interaction.inGuild()) throw new UserFacingError('This command can only be used in a server.')
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    throw new UserFacingError('You need the **Manage Server** permission to manage event flights.')
  }
}

async function handleCreateFlightCommand(interaction) {
  requireFlightManager(interaction)
  const channel = interaction.channel
  if (!channel?.isTextBased() || !channel.isSendable()) {
    throw new UserFacingError('Use this command in a text channel where the bot can announce the flight.')
  }
  const botMember = interaction.guild.members.me ?? await interaction.guild.members.fetchMe()
  const permissions = channel.permissionsFor(botMember)
  if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    throw new UserFacingError('I need View Channel, Send Messages, and Embed Links in this channel.')
  }

  const details = getFlightDetails(interaction, { required: true })
  await interaction.deferReply({ ephemeral: true })
  let flight = await flightStore.create({
    ...details,
    guildId: interaction.guildId,
    createdBy: interaction.user.id,
    createdAt: new Date().toISOString(),
    channelId: channel.id,
  })

  try {
    const message = await channel.send({
      embeds: [createEventFlightEmbed(flight)],
      allowedMentions: { parse: [] },
    })
    flight = await flightStore.edit(interaction.guildId, flight.code, { messageId: message.id })
  } catch (error) {
    try {
      await flightStore.cancel(interaction.guildId, flight.code)
    } catch (cleanupError) {
      console.error(`Failed to cancel incomplete flight ${flight.code}:`, cleanupError)
    }
    throw error
  }

  await interaction.editReply(`Flight **${flight.flightNumber}** announced. Management code: **${flight.code}**. Keep this code private; use it with \`/editflight\` or \`/cancelflight\`.`)
}

async function handleEditFlightCommand(interaction) {
  requireFlightManager(interaction)
  const code = interaction.options.getString('code', true).trim().toUpperCase()
  if (!/^[A-F0-9]{8}$/.test(code)) throw new UserFacingError('Enter the eight-character flight management code.')
  const changes = getFlightDetails(interaction, { required: false })
  if (!Object.keys(changes).length) throw new UserFacingError('Provide at least one flight field to update.')

  await interaction.deferReply({ ephemeral: true })
  const updated = await flightStore.edit(interaction.guildId, code, changes)
  if (!updated) throw new UserFacingError('No active flight was found for that code in this server.')

  let announcementUpdated = false
  if (updated.channelId && updated.messageId) {
    const channel = await client.channels.fetch(updated.channelId)
    if (channel?.isTextBased()) {
      try {
        const message = await channel.messages.fetch(updated.messageId)
        await message.edit({
          embeds: [createEventFlightEmbed(updated)],
          allowedMentions: { parse: [] },
        })
        announcementUpdated = true
      } catch (error) {
        if (error.code !== 10008 && error.code !== 10003) throw error
      }
    }
  }
  if (!announcementUpdated) {
    const channel = interaction.channel
    if (!channel?.isTextBased() || !channel.isSendable()) {
      throw new UserFacingError('The flight was updated, but I could not refresh its announcement in this channel.')
    }
    const message = await channel.send({
      embeds: [createEventFlightEmbed(updated)],
      allowedMentions: { parse: [] },
    })
    await flightStore.edit(interaction.guildId, code, { channelId: channel.id, messageId: message.id })
  }
  await interaction.editReply(`Flight **${updated.flightNumber}** updated.`)
}

async function handleCancelFlightCommand(interaction) {
  requireFlightManager(interaction)
  const code = interaction.options.getString('code', true).trim().toUpperCase()
  if (!/^[A-F0-9]{8}$/.test(code)) throw new UserFacingError('Enter the eight-character flight management code.')

  await interaction.deferReply({ ephemeral: true })
  const cancelled = await flightStore.cancel(interaction.guildId, code)
  if (!cancelled) throw new UserFacingError('No active flight was found for that code in this server.')
  let announcementUpdated = false
  if (cancelled.channelId && cancelled.messageId) {
    const channel = await client.channels.fetch(cancelled.channelId)
    if (channel?.isTextBased()) {
      try {
        const message = await channel.messages.fetch(cancelled.messageId)
        await message.edit({
          embeds: [createEventFlightEmbed(cancelled)],
          allowedMentions: { parse: [] },
        })
        announcementUpdated = true
      } catch (error) {
        if (error.code !== 10008 && error.code !== 10003) throw error
      }
    }
  }
  await interaction.editReply(
    announcementUpdated
      ? `Flight **${cancelled.flightNumber}** was cancelled.`
      : `Flight **${cancelled.flightNumber}** was cancelled, but its original announcement could not be updated.`,
  )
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
      .setTitle(`__${airport} ATIS — Information ${entry.letter ?? '?'}__`)
      .setDescription(`\`\`\`text\n${truncate(entry.content || 'No ATIS text is available.', 3900)}\n\`\`\``)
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

function createUnitedFlightsEmbed(unitedFlights) {
  if (!unitedFlights.length) {
    return new EmbedBuilder()
      .setColor(0x0033a0)
      .setTitle('United Flights')
      .setDescription('No one is flying for United Currently')
      .setTimestamp(new Date())
  }

  const lines = unitedFlights.slice(0, 25).map(([callsign, aircraft]) => {
    const details = [
      aircraft.aircraftType,
      Number.isFinite(aircraft.altitude) ? `FL${Math.round(aircraft.altitude / 100)}` : null,
      Number.isFinite(aircraft.speed) ? `${Math.round(aircraft.speed)} kt` : null,
      aircraft.playerName ? `Pilot: ${aircraft.playerName}` : null,
    ].filter(Boolean)
    return `**${callsign}**${details.length ? ` — ${details.join(' | ')}` : ''}`
  })

  return new EmbedBuilder()
    .setColor(0x0033a0)
    .setTitle('__United / Reunited Flights__')
    .setDescription(lines.join('\n'))
    .setTimestamp(new Date())
}

async function getUnitedFlights() {
  const aircraftData = await getAircraft()
  if (!aircraftData || typeof aircraftData !== 'object' || Array.isArray(aircraftData)) {
    throw new Error('The 24data aircraft response was not an aircraft object.')
  }

  return Object.entries(aircraftData)
    .filter(([callsign]) => /reunited/i.test(callsign))
    .sort(([callsignA], [callsignB]) => callsignA.localeCompare(callsignB))
}

async function updateFlightBoard(board) {
  if (!board) return
  try {
    const channel = await client.channels.fetch(board.channelId)
    if (!channel?.isTextBased() || !channel.isSendable()) return
    const message = await channel.messages.fetch(board.messageId).catch(() => null)
    if (!message) return
    const unitedFlights = await getUnitedFlights()
    await message.edit({ embeds: [createUnitedFlightsEmbed(unitedFlights)] })
  } catch (error) {
    console.error('Failed to update United flights board:', error)
  }
}

async function refreshFlightBoards() {
  const boards = await flightBoardStore.list()
  await Promise.all(boards.map(updateFlightBoard))
}

async function handleFlightsCommand(interaction) {
  await interaction.deferReply({ ephemeral: true })
  const unitedFlights = await getUnitedFlights()
  const channel = interaction.options.getChannel('channel') ?? interaction.channel
  if (!interaction.inGuild()) throw new UserFacingError('This command can only be used in a server.')
  if (!channel?.isTextBased() || !channel.isSendable()) {
    throw new UserFacingError('Choose a text channel where the bot can send messages.')
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    throw new UserFacingError('You need the **Manage Server** permission to post the flights board.')
  }

  const botMember = interaction.guild.members.me ?? await interaction.guild.members.fetchMe()
  const permissions = channel.permissionsFor(botMember)
  if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    throw new UserFacingError('I need View Channel, Send Messages, and Embed Links in that channel.')
  }

  const existing = await flightBoardStore.get(interaction.guildId)
  let message
  if (existing && existing.channelId === channel.id) {
    const existingChannel = await client.channels.fetch(existing.channelId).catch(() => null)
    message = existingChannel?.isTextBased()
      ? await existingChannel.messages.fetch(existing.messageId).catch(() => null)
      : null
  }
  if (message) {
    await message.edit({ embeds: [createUnitedFlightsEmbed(unitedFlights)] })
  } else {
    message = await channel.send({ embeds: [createUnitedFlightsEmbed(unitedFlights)] })
  }
  await flightBoardStore.set({
    guildId: interaction.guildId,
    channelId: channel.id,
    messageId: message.id,
  })
  await interaction.editReply(`The United flights board is now live in ${channel} and updates every 30 seconds.`)
}

async function handleEmergenciesCommand(interaction) {
  await interaction.deferReply()
  const emergencyFlights = filterEmergencyAircraft(await getAircraft())
  if (!emergencyFlights.length) {
    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x0033a0)
          .setTitle('Current Emergencies')
          .setDescription('No aircraft are currently reporting an emergency.'),
      ],
    })
    return
  }

  const lines = emergencyFlights.slice(0, 25).map(([callsign, aircraft]) => {
    const details = [
      aircraft.playerName ? `Pilot: ${aircraft.playerName}` : null,
      aircraft.aircraftType,
      Number.isFinite(aircraft.altitude) ? `${Math.round(aircraft.altitude)} ft` : null,
      Number.isFinite(aircraft.heading) ? `Heading ${Math.round(aircraft.heading)}°` : null,
      Number.isFinite(aircraft.groundSpeed) ? `${Math.round(aircraft.groundSpeed)} kt groundspeed` : null,
    ].filter(Boolean)
    return `**${callsign}**${details.length ? ` — ${details.join(' | ')}` : ''}`
  })

  await interaction.editReply({
    embeds: [
      new EmbedBuilder()
        .setColor(0xd71920)
        .setTitle('Aircraft Reporting an Emergency')
        .setDescription(lines.join('\n')),
    ],
  })
}

async function handleAircraftCommand(interaction) {
  const query = interaction.options.getString('flight', true).trim().toUpperCase()
  if (!query) throw new UserFacingError('Enter a flight callsign or prefix, such as `REUNITED` or `BELTA`.')

  await interaction.deferReply()
  const matches = searchAircraft(await getAircraft(), query)
  if (!matches.length) {
    await interaction.editReply(`No aircraft found matching **${query}**.`)
    return
  }

  const fields = matches.slice(0, 25).map(([callsign, aircraft]) => {
    const details = [
      aircraft.playerName ? `Pilot: ${aircraft.playerName}` : null,
      aircraft.aircraftType ? `Aircraft: ${aircraft.aircraftType}` : null,
      Number.isFinite(aircraft.altitude) ? `Altitude: ${Math.round(aircraft.altitude)} ft` : null,
      Number.isFinite(aircraft.heading) ? `Heading: ${Math.round(aircraft.heading)}°` : null,
      Number.isFinite(aircraft.speed) ? `Speed: ${Math.round(aircraft.speed)} game kt` : null,
      Number.isFinite(aircraft.groundSpeed) ? `Groundspeed: ${Math.round(aircraft.groundSpeed)} game kt` : null,
      aircraft.wind ? `Wind: ${aircraft.wind}` : null,
      aircraft.position && Number.isFinite(aircraft.position.x) && Number.isFinite(aircraft.position.y)
        ? `Position: x ${Math.round(aircraft.position.x)}, y ${Math.round(aircraft.position.y)} studs`
        : null,
      aircraft.isEmergencyOccuring === true ? '**EMERGENCY REPORTED**' : null,
    ].filter(Boolean)
    return {
      name: callsign,
      value: details.length ? details.join('\n') : 'No additional flight details are available.',
      inline: false,
    }
  })

  const embed = new EmbedBuilder()
    .setColor(0x0033a0)
    .setTitle(`AIRCRAFT SEARCH: ${query}`)
    .addFields(fields)
  if (matches.length > fields.length) {
    embed.setDescription(`Showing ${fields.length} of ${matches.length} matching aircraft.`)
  }
  await interaction.editReply({ embeds: [embed] })
}

async function handleFlightPlansCommand(interaction) {
  const callsign = interaction.options.getString('callsign')?.trim().toUpperCase() || undefined
  await interaction.deferReply({ ephemeral: true })
  const plans = flightPlanFeed.getRecent(callsign).slice(0, 25)
  if (!plans.length) {
    const message = callsign
      ? `No recent flight plans found for **${callsign}**.`
      : 'No flight plans have been received since the bot connected to 24data.'
    await interaction.editReply(message)
    return
  }

  const fields = plans.map(({ server, receivedAt, plan }) => {
    const details = [
      plan.robloxName ? `Filed by: ${plan.robloxName}` : null,
      plan.realcallsign && plan.realcallsign !== plan.callsign ? `In-game callsign: ${plan.realcallsign}` : null,
      plan.aircraft ? `Aircraft: ${plan.aircraft}` : null,
      plan.flightrules ? `Rules: ${plan.flightrules}` : null,
      plan.departing || plan.arriving ? `Route: ${plan.departing ?? '?'} → ${plan.arriving ?? '?'}` : null,
      plan.route && plan.route !== 'N/A' ? `Filed route: ${truncate(plan.route, 300)}` : null,
      plan.flightlevel ? `Flight level: ${plan.flightlevel}` : null,
      receivedAt && !Number.isNaN(Date.parse(receivedAt))
        ? `Received: <t:${Math.floor(Date.parse(receivedAt) / 1000)}:R>`
        : null,
    ].filter(Boolean)
    return {
      name: `${plan.callsign.toUpperCase()} · ${server} server`,
      value: details.length ? details.join('\n') : 'No additional flight-plan details are available.',
      inline: false,
    }
  })

  const embed = new EmbedBuilder()
    .setColor(0x0033a0)
    .setTitle(callsign ? `Flight Plans: ${callsign}` : 'Recent Flight Plans')
    .addFields(fields)
  await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } })
}

async function handleControllerCheckCommand(interaction) {
  const user = interaction.options.getUser('user', true)
  await interaction.deferReply({ ephemeral: true })
  const isController = await getControllerStatus(user.id)
  await interaction.editReply(
    isController
      ? `**${user.username}** is currently listed as an ATC 24 controller.`
      : `**${user.username}** is not currently listed as an ATC 24 controller.`,
  )
}

async function handleQueuesCommand(interaction) {
  const airport = normalizeAirport(interaction)
  if (!airport) throw new UserFacingError('Enter a four-letter airport code, for example `IRFD`.')
  await interaction.deferReply()
  const queuedPositions = filterQueuedPositions(await getControllers(), airport)
  if (!queuedPositions.length) {
    await interaction.editReply(`No one is currently queued for **${airport}**.`)
    return
  }

  const fields = queuedPositions.slice(0, 25).map((position) => {
    const names = position.queue.slice(0, 10)
      .map((name, index) => `${index + 1}. ${name}`)
    if (position.queue.length > names.length) {
      names.push(`…and ${position.queue.length - names.length} more`)
    }
    return {
      name: `${airport} ${position.position}${position.holder ? ` · Held by ${position.holder}` : ''}`,
      value: names.join('\n'),
      inline: false,
    }
  })

  const embed = new EmbedBuilder()
    .setColor(0x0033a0)
    .setTitle(`${airport} ATC Queues`)
    .addFields(fields)
  if (queuedPositions.length > fields.length) {
    embed.setDescription(`Showing ${fields.length} of ${queuedPositions.length} queued positions.`)
  }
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
    console.log(`United Airlines PTFS bot logged in as ${readyClient.user.tag}; slash commands registered.`)
    if (bookingApi) {
      const address = await bookingApi.start()
      console.log(`Flight booking API listening on ${address.address}:${address.port}.`)
    }
    flightPlanFeed.start()
    await refreshFlightBoards()
    setInterval(refreshFlightBoards, 30_000)
  } catch (error) {
    console.error('Failed to initialize United Airlines bot services:', error)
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
    else if (interaction.commandName === 'flights') await handleFlightsCommand(interaction)
    else if (interaction.commandName === 'emergencies') await handleEmergenciesCommand(interaction)
    else if (interaction.commandName === 'aircraft') await handleAircraftCommand(interaction)
    else if (interaction.commandName === 'flightplans') await handleFlightPlansCommand(interaction)
    else if (interaction.commandName === 'controllercheck') await handleControllerCheckCommand(interaction)
    else if (interaction.commandName === 'queues') await handleQueuesCommand(interaction)
    else if (interaction.commandName === 'createflight') await handleCreateFlightCommand(interaction)
    else if (interaction.commandName === 'editflight') await handleEditFlightCommand(interaction)
    else if (interaction.commandName === 'cancelflight') await handleCancelFlightCommand(interaction)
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
