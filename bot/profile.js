export const MAX_PROFILE_IMAGE_BYTES = 8 * 1024 * 1024

export class ProfileInputError extends Error {}
export class ProfileUpdateError extends Error {}

export function normalizeBotName(value) {
  if (typeof value !== 'string') {
    throw new ProfileInputError('Enter a valid bot name.')
  }

  const username = value.trim()
  if (username.length < 2 || username.length > 32) {
    throw new ProfileInputError('Bot names must be between 2 and 32 characters.')
  }
  return username
}

export async function editBotProfile(client, changes) {
  try {
    return await client.user.edit(changes)
  } catch (error) {
    const details = error instanceof Error ? error.message : 'Unknown Discord API error.'
    throw new ProfileUpdateError(`Discord rejected the profile update: ${details}`)
  }
}

export async function setGuildNickname(guild, username, reason) {
  const botMember = await guild.members.fetchMe()
  await botMember.setNickname(username, reason)
  return botMember
}
