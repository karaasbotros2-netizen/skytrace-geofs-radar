import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import dotenv from 'dotenv'
import {
  ChannelType,
  Client,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
} from 'discord.js'
import { commands } from './commands.js'
import { createConfigStore } from './config-store.js'
import { createInviteButtonRow } from './invite.js'
import { createStaffApplicationStore } from './staff-application-store.js'
import {
  createSpamTracker,
  findRestrictedWord,
  scheduleWarningDeletion,
  SPAM_TIMEOUT_MS,
} from './moderation.js'
import {
  createStaffApplicationButtons,
  createStaffDecisionModal,
  createStaffApplicationEmbed,
  createStaffApplicationModal,
  getStaffDecisionReason,
  parseStaffDecisionButton,
  parseStaffDecisionModal,
  STAFF_APPLICATION_MODAL_ID,
  updateStaffApplicationEmbed,
} from './staff-application.js'

const DIRECTORY = dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: join(DIRECTORY, '.env') })

const token = process.env.DISCORD_BOT_TOKEN
if (!token) throw new Error('DISCORD_BOT_TOKEN is required. Add it to senti-bot/.env.')

const store = createConfigStore(join(DIRECTORY, 'data', 'config.json'))
const staffApplicationStore = createStaffApplicationStore(join(DIRECTORY, 'data', 'staff-applications.json'))
const spamTracker = createSpamTracker()
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
})
const rest = new REST({ version: '10' }).setToken(token)

class UserFacingError extends Error {}

function requirePermission(interaction, permission, label) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    && !interaction.memberPermissions?.has(permission)) {
    throw new UserFacingError(`You need the **${label}** permission to use this command.`)
  }
}

function requireStaffReviewer(interaction) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    throw new UserFacingError('You need the **Manage Server** permission to review staff applications.')
  }
}

async function handleCommand(interaction) {
  switch (interaction.commandName) {
    case 'invite':
      return interaction.reply({
        content: 'Use this link to invite SentiBot to a server:',
        components: createInviteButtonRow(),
        ephemeral: true,
      })
    case 'staff-apply':
      return interaction.showModal(createStaffApplicationModal())
    case 'setup': {
      requirePermission(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server')
      const channel = interaction.options.getChannel('welcome_channel', true)
      const role = interaction.options.getRole('starter_role', true)
      const botMember = interaction.guild.members.me ?? await interaction.guild.members.fetchMe()
      if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
        throw new UserFacingError('I need the **Manage Roles** permission to assign the starter role.')
      }
      if (role.id === interaction.guildId || role.managed) {
        throw new UserFacingError('Choose a regular server role that SentiBot can assign.')
      }
      if (role.position >= botMember.roles.highest.position) {
        throw new UserFacingError('Move SentiBot’s role above the starter role before setting it up.')
      }
      if (!channel.isTextBased() || !channel.isSendable()) {
        throw new UserFacingError('Choose a text channel where SentiBot can send messages.')
      }
      await store.setWelcome(interaction.guildId, channel.id, role.id)
      return interaction.reply({
        content: `SentiBot will greet new members in ${channel} and assign the **${role.name}** role.`,
        ephemeral: true,
      })
    }
    case 'filter-word': {
      requirePermission(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server')
      const action = interaction.options.getString('action', true)
      const word = interaction.options.getString('word', true)
      const changed = action === 'add'
        ? await store.addForbiddenWord(interaction.guildId, word)
        : await store.removeForbiddenWord(interaction.guildId, word)
      const result = action === 'add'
        ? changed ? `Added **${word.trim()}** to the restricted-word filter.` : 'That word is already in the restricted-word filter.'
        : changed ? `Removed **${word.trim()}** from the restricted-word filter.` : 'That word was not in the restricted-word filter.'
      return interaction.reply({ content: result, ephemeral: true })
    }
    case 'purge': {
      requirePermission(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages')
      const amount = interaction.options.getInteger('amount', true)
      const channel = interaction.channel
      if (!channel?.isTextBased() || !channel.messages) {
        throw new UserFacingError('Use this command in a server text channel.')
      }
      let deleted
      if (amount === 1) {
        const recentMessages = await channel.messages.fetch({ limit: 1 })
        const message = recentMessages.first()
        if (message) {
          await message.delete()
          deleted = 1
        } else {
          deleted = 0
        }
      } else {
        const messages = await channel.bulkDelete(amount, true)
        deleted = messages.size
      }
      return interaction.reply({
        content: `Deleted ${deleted} message${deleted === 1 ? '' : 's'}. Messages older than 14 days are skipped by Discord.`,
        ephemeral: true,
      })
    }
    default:
      throw new UserFacingError('That command is not available.')
  }
}

function findStaffApplicationChannel(guild) {
  const channels = guild.channels.cache.filter((channel) => (
    channel.name === 'staff'
    && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)
  ))
  if (channels.size === 0) {
    throw new UserFacingError('A text channel named #staff is required to receive applications.')
  }
  if (channels.size > 1) {
    throw new UserFacingError('More than one text channel is named #staff. Rename the channel that should receive applications.')
  }
  return channels.first()
}

async function submitStaffApplication(interaction) {
  if (!interaction.inGuild()) {
    throw new UserFacingError('Staff applications can only be submitted from this server.')
  }
  const channel = findStaffApplicationChannel(interaction.guild)
  const botMember = interaction.guild.members.me ?? await interaction.guild.members.fetchMe()
  const requiredPermissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
  ]
  if (!channel.permissionsFor(botMember)?.has(requiredPermissions)) {
    throw new UserFacingError('SentiBot needs View Channel, Send Messages, and Embed Links permissions in #staff.')
  }
  const applicationId = randomUUID()
  const applicationMessage = await channel.send({
    embeds: [createStaffApplicationEmbed(interaction)],
    components: createStaffApplicationButtons(applicationId),
    allowedMentions: { parse: [] },
  })
  try {
    await staffApplicationStore.add({
      id: applicationId,
      guildId: interaction.guildId,
      channelId: channel.id,
      messageId: applicationMessage.id,
      applicantId: interaction.user.id,
      status: 'pending',
      submittedAt: new Date().toISOString(),
    })
  } catch (error) {
    try {
      await applicationMessage.delete()
    } catch (cleanupError) {
      console.error('Failed to remove a staff application that could not be saved:', cleanupError)
    }
    throw error
  }
  await interaction.reply({
    content: 'Your staff application has been submitted for review.',
    ephemeral: true,
  })
}

async function reviewStaffApplication(interaction, applicationId) {
  if (!interaction.inGuild()) {
    throw new UserFacingError('Staff applications can only be reviewed in a server.')
  }
  requireStaffReviewer(interaction)
  const application = await staffApplicationStore.get(applicationId)
  if (!application
    || application.guildId !== interaction.guildId
    || application.channelId !== interaction.channelId
    || application.messageId !== interaction.message.id) {
    throw new UserFacingError('This staff application could not be found.')
  }
  if (application.status !== 'pending') {
    return interaction.reply({ content: `This application has already been ${application.status}.`, ephemeral: true })
  }
  const decision = parseStaffDecisionButton(interaction.customId)?.decision
  if (decision !== 'approve' && decision !== 'reject') {
    throw new UserFacingError('That application action is not available.')
  }
  return interaction.showModal(createStaffDecisionModal(decision, applicationId))
}

async function submitStaffDecision(interaction, decisionRequest) {
  if (!interaction.inGuild()) {
    throw new UserFacingError('Staff applications can only be reviewed in a server.')
  }
  requireStaffReviewer(interaction)
  const { applicationId, decision } = decisionRequest
  const application = await staffApplicationStore.get(applicationId)
  if (!application
    || application.guildId !== interaction.guildId
    || application.channelId !== interaction.channelId) {
    throw new UserFacingError('This staff application could not be found.')
  }
  if (application.status !== 'pending') {
    throw new UserFacingError(`This application has already been ${application.status}.`)
  }
  const reason = getStaffDecisionReason(interaction)
  if (reason.length < 10) {
    throw new UserFacingError('Please provide a reason of at least 10 non-space characters.')
  }

  await interaction.deferReply({ ephemeral: true })
  const channel = await interaction.guild.channels.fetch(application.channelId)
  if (!channel?.isTextBased() || !channel.messages) {
    throw new UserFacingError('The #staff channel for this application is unavailable.')
  }
  const applicationMessage = await channel.messages.fetch(application.messageId)
  if (!applicationMessage.embeds[0] || applicationMessage.author.id !== client.user.id) {
    throw new UserFacingError('The original staff application message could not be verified.')
  }

  const finalStatus = decision === 'approve' ? 'approved' : 'rejected'
  const savedDecision = await staffApplicationStore.decide(applicationId, {
    status: finalStatus,
    reason,
    reviewerId: interaction.user.id,
    reviewerTag: interaction.user.tag,
    decidedAt: new Date().toISOString(),
  })
  if (!savedDecision) {
    return interaction.editReply(`This application has already been reviewed.`)
  }

  let messageUpdated = true
  try {
    await applicationMessage.edit({
      embeds: [
        updateStaffApplicationEmbed(
          applicationMessage.embeds[0],
          finalStatus,
          reason,
          `${interaction.user.tag} (${interaction.user.id})`,
        ),
      ],
      components: createStaffApplicationButtons(applicationId, true),
    })
  } catch (error) {
    messageUpdated = false
    console.error(`Failed to update reviewed staff application ${applicationId}:`, error)
  }

  let applicantNotified = true
  try {
    const applicant = await client.users.fetch(application.applicantId)
    await applicant.send({
      content: `Your staff application has been **${finalStatus}**.\n\n**Reason:** ${reason}`,
      allowedMentions: { parse: [] },
    })
  } catch (error) {
    applicantNotified = false
    console.error(`Failed to DM applicant ${application.applicantId} about application ${applicationId}:`, error)
  }

  const result = [`Application marked **${finalStatus}**.`]
  if (applicantNotified) result.push('The applicant was notified by DM.')
  else result.push('I could not DM the applicant; they may have DMs disabled or blocked the bot.')
  if (!messageUpdated) result.push('The application message could not be updated, but its decision was saved.')
  return interaction.editReply(result.join(' '))
}

async function welcomeNewMember(member) {
  const config = await store.getGuild(member.guild.id)
  if (config.starterRoleId) {
    await member.roles.add(config.starterRoleId, 'SentiBot starter role')
  }
  if (config.welcomeChannelId) {
    const channel = await member.guild.channels.fetch(config.welcomeChannelId)
    if (!channel?.isTextBased() || !channel.isSendable()) {
      throw new Error(`Configured welcome channel ${config.welcomeChannelId} is unavailable or not sendable.`)
    }
    await channel.send({
      content: `Welcome to the server, ${member}!`,
      allowedMentions: { users: [member.id] },
    })
  }
}

async function moderateMessage(message) {
  if (!message.guildId || message.author.bot || message.webhookId) return

  const member = message.member ?? await message.guild.members.fetch(message.author.id)
  if (!member.permissions.has(PermissionFlagsBits.ManageMessages)
    && spamTracker.record(message.guildId, message.author.id)) {
    try {
      await message.delete()
    } catch (error) {
      console.error(`Failed to delete spam message ${message.id}:`, error)
    }

    if (member.moderatable) {
      try {
        await member.timeout(SPAM_TIMEOUT_MS, 'SentiBot anti-spam protection')
        return
      } catch (error) {
        console.error(`Failed to timeout spammer ${message.author.id}:`, error)
      }
    }

    await message.channel.send({
      content: `${message.author}, SentiBot detected spam but could not apply the timeout. Please slow down and contact a moderator.`,
      allowedMentions: { users: [message.author.id] },
    })
    return
  }

  const { forbiddenWords = [] } = await store.getGuild(message.guildId)
  if (!forbiddenWords.length) return
  if (findRestrictedWord(message.content, forbiddenWords)) {
    await message.delete()
    const warning = await message.channel.send({
      content: `${message.author}, that message was removed because it contains a restricted word.`,
      allowedMentions: { users: [message.author.id] },
    })
    scheduleWarningDeletion(warning)
  }
}

client.once('ready', async (readyClient) => {
  try {
    await rest.put(Routes.applicationCommands(readyClient.user.id), { body: commands })
    console.log(`SentiBot logged in as ${readyClient.user.tag}; moderation commands registered globally.`)
  } catch (error) {
    console.error('Failed to register SentiBot commands:', error)
    process.exitCode = 1
    await client.destroy()
  }
})

client.on('guildMemberAdd', (member) => {
  welcomeNewMember(member).catch((error) => {
    console.error(`Failed to welcome new member ${member.id} in guild ${member.guild.id}:`, error)
  })
})

client.on('messageCreate', (message) => {
  moderateMessage(message).catch((error) => {
    console.error(`Failed to moderate message ${message.id} in guild ${message.guildId ?? 'DM'}:`, error)
  })
})

client.on('interactionCreate', async (interaction) => {
  if (interaction.isButton()) {
    const review = parseStaffDecisionButton(interaction.customId)
    if (!review) return
    try {
      await reviewStaffApplication(interaction, review.applicationId)
    } catch (error) {
      const userFacing = error instanceof UserFacingError
      if (!userFacing) console.error('Failed to open a staff application review:', error)
      try {
        await interaction.reply({
          content: userFacing ? error.message : 'The application could not be opened for review.',
          ephemeral: true,
        })
      } catch (replyError) {
        console.error('Failed to respond to a staff application review:', replyError)
      }
    }
    return
  }

  if (interaction.isModalSubmit()) {
    const decisionRequest = parseStaffDecisionModal(interaction.customId)
    if (decisionRequest) {
      try {
        await submitStaffDecision(interaction, decisionRequest)
      } catch (error) {
        const userFacing = error instanceof UserFacingError
        if (!userFacing) console.error('Failed to decide a SentiBot staff application:', error)
        const response = {
          content: userFacing ? error.message : 'The application decision could not be completed.',
          ephemeral: true,
        }
        try {
          if (interaction.deferred) await interaction.editReply(response)
          else await interaction.reply(response)
        } catch (replyError) {
          console.error('Failed to respond to a staff application decision:', replyError)
        }
      }
      return
    }
  }

  if (interaction.isModalSubmit() && interaction.customId === STAFF_APPLICATION_MODAL_ID) {
    try {
      await submitStaffApplication(interaction)
    } catch (error) {
      const userFacing = error instanceof UserFacingError
      if (!userFacing) console.error('Failed to submit a SentiBot staff application:', error)
      try {
        await interaction.reply({
          content: userFacing ? error.message : 'Your application could not be submitted. Please contact a server administrator.',
          ephemeral: true,
        })
      } catch (replyError) {
        console.error('Failed to respond to the SentiBot staff application:', replyError)
      }
    }
    return
  }
  if (!interaction.isChatInputCommand()) return

  try {
    if (!interaction.inGuild()) throw new UserFacingError('This command can only be used in a server.')
    await handleCommand(interaction)
  } catch (error) {
    const userFacing = error instanceof UserFacingError
    if (!userFacing) console.error(`/${interaction.commandName} failed:`, error)
    const response = {
      content: userFacing ? error.message : 'The command failed. Check SentiBot’s permissions and try again.',
      ephemeral: true,
    }
    try {
      if (interaction.replied || interaction.deferred) await interaction.followUp(response)
      else await interaction.reply(response)
    } catch (replyError) {
      console.error(`Failed to respond to /${interaction.commandName}:`, replyError)
    }
  }
})

client.login(token).catch((error) => {
  console.error('SentiBot Discord login failed:', error)
  process.exitCode = 1
})
