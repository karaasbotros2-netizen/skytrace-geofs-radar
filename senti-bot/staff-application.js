import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js'

export const STAFF_APPLICATION_MODAL_ID = 'sentibot:staff-application'
const STAFF_DECISION_BUTTON_PREFIX = 'sentibot:staff-review'
const STAFF_DECISION_MODAL_PREFIX = 'sentibot:staff-decision'
const STAFF_DECISION_REASON_ID = 'decision_reason'

export const STAFF_APPLICATION_QUESTIONS = [
  {
    id: 'motivation',
    label: 'Why do you want to join staff?',
    placeholder: 'What strengths would you bring, and how would they help this community?',
  },
  {
    id: 'experience',
    label: 'What relevant experience do you have?',
    placeholder: 'Include moderation, support, or roleplay experience—and what you learned.',
  },
  {
    id: 'roleplay_scenario',
    label: 'How would you handle repeated RP rule breaks?',
    placeholder: 'Describe your steps after a clear warning, including when you would escalate.',
  },
  {
    id: 'friend_scenario',
    label: 'How would you handle a friend breaking rules?',
    placeholder: 'Explain how you would stay fair, document the issue, and avoid favoritism.',
  },
  {
    id: 'availability',
    label: 'What is your availability and timezone?',
    placeholder: 'Share typical days/hours and how much time you can reliably commit.',
  },
]

export function createStaffApplicationModal() {
  const modal = new ModalBuilder()
    .setCustomId(STAFF_APPLICATION_MODAL_ID)
    .setTitle('SentiBot Staff Application')

  for (const question of STAFF_APPLICATION_QUESTIONS) {
    const input = new TextInputBuilder()
      .setCustomId(question.id)
      .setLabel(question.label)
      .setPlaceholder(question.placeholder)
      .setStyle(TextInputStyle.Paragraph)
      .setMinLength(20)
      .setMaxLength(1000)
      .setRequired(true)
    modal.addComponents(new ActionRowBuilder().addComponents(input))
  }

  return modal
}

export function createStaffApplicationEmbed(interaction) {
  const embed = new EmbedBuilder()
    .setColor(0xe0a12d)
    .setTitle('Staff Application — Pending')
    .setDescription(`Submitted by ${interaction.user} (${interaction.user.tag})`)
    .addFields(
      { name: 'Status', value: 'Pending review', inline: true },
      ...STAFF_APPLICATION_QUESTIONS.map((question) => ({
        name: question.label,
        value: interaction.fields.getTextInputValue(question.id),
      })),
    )
    .setTimestamp()

  return embed
}

export function createStaffApplicationButtons(applicationId, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${STAFF_DECISION_BUTTON_PREFIX}:approve:${applicationId}`)
        .setLabel('Approve')
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${STAFF_DECISION_BUTTON_PREFIX}:reject:${applicationId}`)
        .setLabel('Reject')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(disabled),
    ),
  ]
}

export function parseStaffDecisionButton(customId) {
  const match = customId.match(/^sentibot:staff-review:(approve|reject):([a-f0-9-]+)$/i)
  return match ? { decision: match[1], applicationId: match[2] } : undefined
}

export function createStaffDecisionModal(decision, applicationId) {
  const isApproval = decision === 'approve'
  const input = new TextInputBuilder()
    .setCustomId(STAFF_DECISION_REASON_ID)
    .setLabel(isApproval ? 'Reason for approval' : 'Reason for rejection')
    .setPlaceholder(isApproval
      ? 'Explain why this application was approved.'
      : 'Explain why this application was rejected and any next steps.')
    .setStyle(TextInputStyle.Paragraph)
    .setMinLength(10)
    .setMaxLength(1000)
    .setRequired(true)
  return new ModalBuilder()
    .setCustomId(`${STAFF_DECISION_MODAL_PREFIX}:${decision}:${applicationId}`)
    .setTitle(isApproval ? 'Approve Staff Application' : 'Reject Staff Application')
    .addComponents(new ActionRowBuilder().addComponents(input))
}

export function parseStaffDecisionModal(customId) {
  const match = customId.match(/^sentibot:staff-decision:(approve|reject):([a-f0-9-]+)$/i)
  return match ? { decision: match[1], applicationId: match[2] } : undefined
}

export function getStaffDecisionReason(interaction) {
  return interaction.fields.getTextInputValue(STAFF_DECISION_REASON_ID).trim()
}

export function updateStaffApplicationEmbed(embed, decision, reason, reviewer) {
  const approved = decision === 'approved'
  return EmbedBuilder.from(embed)
    .setTitle(`Staff Application — ${approved ? 'Approved' : 'Rejected'}`)
    .setColor(approved ? 0x36a269 : 0xd64545)
    .addFields(
      { name: 'Decision reason', value: reason },
      { name: 'Reviewed by', value: reviewer },
    )
}
