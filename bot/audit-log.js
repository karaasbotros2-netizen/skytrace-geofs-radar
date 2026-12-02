import { lufthansaEmbed } from './embeds.js'

export const COMMAND_AUDIT_RECIPIENT_ID = '1388554248144293919'

function getOptionValues(options = []) {
  return options.flatMap((option) => [
    ...(typeof option.value === 'string' ? [option.value] : []),
    ...getOptionValues(option.options),
  ]).filter(Boolean).sort((a, b) => b.length - a.length)
}

function redactOptionValues(text, interaction) {
  return getOptionValues(interaction.options?.data).reduce(
    (result, value) => result.split(value).join('[redacted command input]'),
    String(text ?? ''),
  )
}

function limitField(value, maxLength = 1024) {
  const text = String(value || 'No details available.')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text
}

export function createCommandAuditor(client, recipientId = COMMAND_AUDIT_RECIPIENT_ID) {
  return async function sendCommandAudit(interaction, succeeded, failure) {
    if (!interaction.guildId) return

    const result = succeeded ? 'Completed successfully' : 'Failed'
    const embed = lufthansaEmbed(
      'Command activity audit',
      `/${interaction.commandName} ${succeeded ? 'completed successfully' : 'failed'}.`,
    ).addFields(
      { name: 'Used by', value: `${interaction.user.username}\nID: ${interaction.user.id}`, inline: true },
      { name: 'Server', value: `${interaction.guild?.name || 'Unknown server'}\nID: ${interaction.guildId}`, inline: true },
      { name: 'Result', value: result, inline: true },
    )
    if (!succeeded) {
      const details = failure?.details || 'The command failed without providing error details.'
      const code = failure?.code ? `\nCode: ${failure.code}` : ''
      embed.addFields(
        {
          name: 'What went wrong',
          value: limitField(`${redactOptionValues(details, interaction)}${code}`),
        },
        {
          name: 'How to fix it',
          value: limitField(redactOptionValues(
            failure?.fix || 'Check the bot logs for the underlying error, verify the bot and command permissions, then retry.',
            interaction,
          )),
        },
      )
    }

    try {
      const recipient = await client.users.fetch(recipientId)
      await recipient.send({ embeds: [embed], allowedMentions: { parse: [] } })
    } catch (error) {
      console.error('Failed to deliver command audit notification:', error)
    }
  }
}
