import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js'

export const commands = [
  new SlashCommandBuilder()
    .setName('reaction-role')
    .setDescription('Post the United Airlines PTFS reaction-role board')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .toJSON(),
  new SlashCommandBuilder()
    .setName('atis')
    .setDescription('Show ATIS information for an airport or a letter summary for all airports')
    .addStringOption((option) =>
      option
        .setName('airport')
        .setDescription('Four-letter ICAO airport code, for example ISAU')
        .setRequired(false),
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName('controller')
    .setDescription('Show who is controlling an airport or all ATC positions')
    .addStringOption((option) =>
      option
        .setName('airport')
        .setDescription('Four-letter ICAO airport code, for example ISAU')
        .setRequired(false),
    )
    .toJSON(),
]
