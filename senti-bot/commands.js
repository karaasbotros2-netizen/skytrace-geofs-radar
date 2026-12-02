import {
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js'

export const commands = [
  new SlashCommandBuilder()
    .setName('invite')
    .setDescription('Get the link to invite SentiBot to a server'),
  new SlashCommandBuilder()
    .setName('staff-apply')
    .setDescription('Apply to join the server staff team'),
  new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Set the welcome channel and starter role')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((option) => option
      .setName('welcome_channel')
      .setDescription('Text channel where new members are greeted')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(true))
    .addRoleOption((option) => option
      .setName('starter_role')
      .setDescription('Role automatically assigned to new members')
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('filter-word')
    .setDescription('Add or remove a restricted word or phrase')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) => option
      .setName('action')
      .setDescription('Whether to add or remove a word')
      .addChoices(
        { name: 'Add', value: 'add' },
        { name: 'Remove', value: 'remove' },
      )
      .setRequired(true))
    .addStringOption((option) => option
      .setName('word')
      .setDescription('Restricted word or phrase (up to 50 characters)')
      .setMinLength(1)
      .setMaxLength(50)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Delete up to 100 recent messages from this channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((option) => option
      .setName('amount')
      .setDescription('Number of recent messages to delete')
      .setMinValue(1)
      .setMaxValue(100)
      .setRequired(true)),
].map((command) => command.toJSON())
