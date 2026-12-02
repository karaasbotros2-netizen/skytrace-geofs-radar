import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js'

export const SENTIBOT_INVITE_URL = 'https://discord.com/oauth2/authorize?client_id=1577125848530681886&permissions=8&integration_type=0&scope=bot+applications.commands'

export function createInviteButtonRow() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Invite SentiBot')
        .setStyle(ButtonStyle.Link)
        .setURL(SENTIBOT_INVITE_URL),
    ),
  ]
}
