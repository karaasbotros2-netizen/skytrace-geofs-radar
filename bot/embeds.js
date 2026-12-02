import { EmbedBuilder } from 'discord.js'

const LUFTHANSA_BLUE = 0x05164d
const LUFTHANSA_YELLOW = 0xf9ba00

export function lufthansaEmbed(title, description) {
  return new EmbedBuilder()
    .setColor(LUFTHANSA_BLUE)
    .setAuthor({ name: 'Lufthansa Airlines PTFS' })
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: 'Lufthansa Airlines PTFS · Virtual airline' })
    .setTimestamp()
}

export function flightEmbed(flight) {
  const embed = lufthansaEmbed(
    `✈ ${flight.callsign} · ${flight.departure} → ${flight.arrival}`,
    'A Lufthansa Airlines PTFS flight has been scheduled.',
  )
    .setColor(LUFTHANSA_YELLOW)
    .addFields(
      { name: 'Aircraft', value: flight.aircraft, inline: true },
      { name: 'Flight time', value: flight.flightTime, inline: true },
      { name: 'Boarding', value: `<t:${Math.floor(Date.parse(flight.boardingTime) / 1000)}:F>`, inline: false },
      { name: 'Departure', value: `<t:${Math.floor(Date.parse(flight.departureTime) / 1000)}:F>`, inline: false },
    )

  if (flight.notes) embed.addFields({ name: 'Notes', value: flight.notes })
  return embed
}
