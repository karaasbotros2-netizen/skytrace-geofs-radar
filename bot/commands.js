import {
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js'

export const commands = [
  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Remove a member from the server')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption((option) => option.setName('user').setDescription('Member to kick').setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for the kick').setMaxLength(500)),
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a member from the server')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption((option) => option.setName('user').setDescription('Member to ban').setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for the ban').setMaxLength(500)),
  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Timeout a member for up to 28 days')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) => option.setName('user').setDescription('Member to timeout').setRequired(true))
    .addIntegerOption((option) => option.setName('minutes').setDescription('Timeout duration in minutes').setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for the timeout').setMaxLength(500)),
  new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Post an announcement to a channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) => option.setName('message').setDescription('Announcement text').setMaxLength(2000).setRequired(true))
    .addChannelOption((option) => option.setName('channel').setDescription('Channel to announce in').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)),
  new SlashCommandBuilder()
    .setName('schedflight')
    .setDescription('Schedule and announce a Lufthansa PTFS flight')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) => option.setName('callsign').setDescription('Flight callsign').setMaxLength(20).setRequired(true))
    .addStringOption((option) => option.setName('departure_icao').setDescription('Four-letter departure airport ICAO').setMinLength(4).setMaxLength(4).setRequired(true))
    .addStringOption((option) => option.setName('arrival_icao').setDescription('Four-letter arrival airport ICAO').setMinLength(4).setMaxLength(4).setRequired(true))
    .addStringOption((option) => option.setName('aircraft').setDescription('Aircraft type').setMaxLength(50).setRequired(true))
    .addStringOption((option) => option.setName('departure_time').setDescription('ISO date/time including timezone, e.g. 2026-12-01T18:00Z').setMaxLength(25).setRequired(true))
    .addStringOption((option) => option.setName('boarding_time').setDescription('ISO date/time including timezone, e.g. 2026-12-01T17:30Z').setMaxLength(25).setRequired(true))
    .addStringOption((option) => option.setName('flight_time').setDescription('Estimated duration, e.g. 2h 30m').setMaxLength(30).setRequired(true))
    .addStringOption((option) => option.setName('notes').setDescription('Optional flight details').setMaxLength(1000)),
  new SlashCommandBuilder()
    .setName('points')
    .setDescription('Check your activity points or another member’s points')
    .addUserOption((option) => option.setName('user').setDescription('Member whose points to check')),
  new SlashCommandBuilder()
    .setName('redeem')
    .setDescription('Redeem points for a first-class upgrade')
    .addStringOption((option) => option.setName('reward').setDescription('Reward to redeem').addChoices({ name: 'First-class upgrade (100 points)', value: 'first_class' }).setRequired(true)),
  new SlashCommandBuilder()
    .setName('profile')
    .setDescription('Change the bot profile picture')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addAttachmentOption((option) => option.setName('picture').setDescription('New bot profile picture').setRequired(true)),
  new SlashCommandBuilder()
    .setName('name')
    .setDescription('Change the bot nickname in this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) => option.setName('name').setDescription('New server nickname (2–32 characters)').setMinLength(2).setMaxLength(32).setRequired(true)),
].map((command) => command.toJSON())
