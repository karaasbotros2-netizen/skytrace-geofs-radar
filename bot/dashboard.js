const MAX_AVATAR_BYTES = 8 * 1024 * 1024
const form = document.querySelector('#profile-form')
const nameInput = document.querySelector('#bot-name')
const avatarInput = document.querySelector('#avatar-file')
const avatarPreview = document.querySelector('#avatar-preview')
const currentName = document.querySelector('#current-name')
const saveButton = document.querySelector('#save-button')
const statusMessage = document.querySelector('#status')
let originalUsername = ''
let previewUrl = null

function setStatus(message, state = '') {
  statusMessage.textContent = message
  statusMessage.dataset.state = state
}

async function requestProfile(method = 'GET', body) {
  const response = await fetch('/api/profile', {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'The profile request failed.')
  return result
}

function applyProfile(profile) {
  originalUsername = profile.username
  nameInput.value = profile.username
  currentName.textContent = profile.username
  avatarPreview.src = profile.avatarUrl
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(reader.result))
    reader.addEventListener('error', () => reject(new Error('Could not read the selected image.')))
    reader.readAsDataURL(file)
  })
}

avatarInput.addEventListener('change', () => {
  const file = avatarInput.files[0]
  if (previewUrl) URL.revokeObjectURL(previewUrl)
  previewUrl = null
  if (!file) return
  if (!file.type.startsWith('image/')) {
    avatarInput.value = ''
    setStatus('Choose an image file.', 'error')
    return
  }
  if (file.size > MAX_AVATAR_BYTES) {
    avatarInput.value = ''
    setStatus('Avatar images must be smaller than 8 MB.', 'error')
    return
  }

  previewUrl = URL.createObjectURL(file)
  avatarPreview.src = previewUrl
  setStatus('New image selected. Save to apply it to Discord.')
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const username = nameInput.value.trim()
  if (username.length < 2 || username.length > 32) {
    setStatus('Bot names must be between 2 and 32 characters.', 'error')
    return
  }

  const file = avatarInput.files[0]
  const changes = {}
  if (username !== originalUsername) changes.username = username
  if (!file && !Object.keys(changes).length) {
    setStatus('Change the bot name or choose a new profile picture first.')
    return
  }

  saveButton.disabled = true
  setStatus('Updating the bot profile…')
  try {
    if (file) changes.avatarDataUrl = await readFileAsDataUrl(file)
    applyProfile(await requestProfile('POST', changes))
    avatarInput.value = ''
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = null
    setStatus('Bot profile updated successfully.', 'success')
  } catch (error) {
    setStatus(error.message, 'error')
  } finally {
    saveButton.disabled = false
  }
})

requestProfile()
  .then(applyProfile)
  .catch((error) => {
    setStatus(`Could not load the bot profile: ${error.message}`, 'error')
    saveButton.disabled = true
  })
