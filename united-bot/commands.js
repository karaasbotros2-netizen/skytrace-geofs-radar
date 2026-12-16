import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js'

function addFlightDetails(command, required) {
  const stringOption = (option, name, description, maxLength = 100) =>
    option.setName(name).setDescription(description).setMaxLength(maxLength).setRequired(required)

  return command
    .addStringOption((option) => stringOption(option, 'flight-at', 'Event date and time in UTC, e.g. 2026-12-03T18:00', 16))
    .addStringOption((option) => stringOption(option, 'departure', 'Departure airport or destination'))
    .addStringOption((option) => stringOption(option, 'boarding-time', 'Boarding time in UTC, HH:MM', 5))
    .addStringOption((option) => stringOption(option, 'departure-time', 'Departure time in UTC, HH:MM', 5))
    .addStringOption((option) => stringOption(option, 'arrival', 'Arrival airport or destination'))
    .addStringOption((option) => stringOption(option, 'aircraft', 'Aircraft type'))
    .addStringOption((option) => stringOption(option, 'flight-number', 'Flight number', 32))
    .addStringOption((option) => stringOption(option, 'eft', 'Estimated flight time, HH:MM', 5))
    .addStringOption((option) => stringOption(option, 'captain', 'Captain'))
    .addStringOption((option) => option
      .setName('first-officer')
      .setDescription('First officer (optional)')
      .setMaxLength(100)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('ground-crew')
      .setDescription('Ground crew (optional)')
      .setMaxLength(100)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('atc')
      .setDescription('ATC (optional)')
      .setMaxLength(100)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('flight-attendants')
      .setDescription('Flight attendants (optional)')
      .setMaxLength(100)
      .setRequired(false))
    .addStringOption((option) => stringOption(option, 'game', 'Game the flight is in'))
}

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
  new SlashCommandBuilder()
    .setName('flights')
    .setDescription('Show current United or Reunited flights')
    .addChannelOption((option) =>
      option
        .setName('channel')
        .setDescription('Text channel to post the automatically updating flights board')
        .setRequired(false),
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .toJSON(),
  new SlashCommandBuilder()
    .setName('emergencies')
    .setDescription('Show aircraft currently reporting an emergency')
    .toJSON(),
  new SlashCommandBuilder()
    .setName('aircraft')
    .setDescription('Search live aircraft by callsign or callsign prefix')
    .addStringOption((option) =>
      option
        .setName('flight')
        .setDescription('Flight callsign or prefix in CAPS, for example REUNITED or BELTA')
        .setRequired(true)
        .setMaxLength(32),
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName('flightplans')
    .setDescription('Show recently filed flight plans')
    .addStringOption((option) =>
      option
        .setName('callsign')
        .setDescription('Optional callsign or prefix to search')
        .setRequired(false)
        .setMaxLength(32),
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName('controllercheck')
    .setDescription('Check whether a Discord user is currently an ATC 24 controller')
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription('Discord user to check')
        .setRequired(true),
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName('queues')
    .setDescription('Show queued controllers at an airport')
    .addStringOption((option) =>
      option
        .setName('airport')
        .setDescription('Four-letter ICAO airport code, for example IRFD')
        .setRequired(true),
    )
    .toJSON(),
  addFlightDetails(
    new SlashCommandBuilder()
      .setName('createflight')
      .setDescription('Create and announce a United Airlines PTFS event flight')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
    true,
  ).toJSON(),
  addFlightDetails(
    new SlashCommandBuilder()
      .setName('editflight')
      .setDescription('Edit a flight using its management code')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addStringOption((option) =>
        option
          .setName('code')
          .setDescription('Flight management code')
          .setMinLength(8)
          .setMaxLength(8)
          .setRequired(true),
      ),
    false,
  ).toJSON(),
  new SlashCommandBuilder()
    .setName('cancelflight')
    .setDescription('Cancel a flight using its management code')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName('code')
        .setDescription('Flight management code')
        .setMinLength(8)
        .setMaxLength(8)
        .setRequired(true),
    )
    .toJSON(),
]
