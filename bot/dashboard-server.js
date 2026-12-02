import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { editBotProfile, normalizeBotName, ProfileInputError } from './profile.js'

const HOST = '127.0.0.1'
const PORT = 3031
const MAX_AVATAR_BYTES = 8 * 1024 * 1024
const MAX_REQUEST_BYTES = 12 * 1024 * 1024
const DIRECTORY = dirname(fileURLToPath(import.meta.url))
const ASSETS = new Map([
  ['/', ['dashboard.html', 'text/html; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript; charset=utf-8']],
])

class DashboardError extends Error {
  constructor(message, statusCode) {
    super(message)
    this.statusCode = statusCode
  }
}

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(data))
}

function validateOrigin(request, expectedOrigin, required = false) {
  const origin = request.headers.origin
  if ((!origin && required) || (origin && origin !== expectedOrigin)) {
    throw new DashboardError('This dashboard only accepts requests from its own local page.', 403)
  }
}

async function readJson(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new DashboardError('Send profile updates as JSON.', 415)
  }

  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_REQUEST_BYTES) {
      throw new DashboardError('The profile update is too large.', 413)
    }
    chunks.push(chunk)
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new DashboardError('The profile update is not valid JSON.', 400)
  }
}

function decodeAvatar(dataUrl) {
  if (dataUrl === undefined) return undefined
  if (typeof dataUrl !== 'string') {
    throw new DashboardError('Choose a valid image file.', 400)
  }

  const match = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
  if (!match) {
    throw new DashboardError('Use a PNG, JPEG, WebP, or GIF image.', 400)
  }

  const image = Buffer.from(match[1], 'base64')
  if (image.length === 0 || image.length > MAX_AVATAR_BYTES) {
    throw new DashboardError('Avatar images must be smaller than 8 MB.', 400)
  }
  return image
}

async function updateProfile(client, request) {
  const body = await readJson(request)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new DashboardError('The profile update must be a JSON object.', 400)
  }

  const changes = {}
  if (body.username !== undefined) {
    try {
      const username = normalizeBotName(body.username)
      if (username !== client.user.username) changes.username = username
    } catch (error) {
      if (error instanceof ProfileInputError) throw new DashboardError(error.message, 400)
      throw error
    }
  }

  const avatar = decodeAvatar(body.avatarDataUrl)
  if (avatar) changes.avatar = avatar
  if (Object.keys(changes).length === 0) {
    throw new DashboardError('Change the bot name or choose a new profile picture first.', 400)
  }

  const updatedUser = await editBotProfile(client, changes)
  return {
    username: updatedUser.username,
    avatarUrl: updatedUser.displayAvatarURL({ extension: 'png', size: 256 }),
  }
}

export async function startDashboardServer(client, { port = PORT } = {}) {
  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' https://cdn.discordapp.com https://media.discordapp.net blob: data:; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    )

    try {
      const actualPort = server.address()?.port ?? port
      const host = request.headers.host
      const allowedHosts = new Set([`${HOST}:${actualPort}`, `localhost:${actualPort}`])
      if (!allowedHosts.has(host)) {
        throw new DashboardError('The dashboard is available only on this computer.', 403)
      }

      const expectedOrigin = `http://${host}`
      const url = new URL(request.url, expectedOrigin)
      const asset = ASSETS.get(url.pathname)

      if (request.method === 'GET' && asset) {
        const [fileName, contentType] = asset
        response.writeHead(200, { 'Content-Type': contentType })
        response.end(await readFile(join(DIRECTORY, fileName)))
        return
      }

      if (url.pathname === '/api/profile' && request.method === 'GET') {
        validateOrigin(request, expectedOrigin)
        sendJson(response, 200, {
          username: client.user.username,
          avatarUrl: client.user.displayAvatarURL({ extension: 'png', size: 256 }),
        })
        return
      }

      if (url.pathname === '/api/profile' && request.method === 'POST') {
        validateOrigin(request, expectedOrigin, true)
        const profile = await updateProfile(client, request)
        sendJson(response, 200, profile)
        return
      }

      sendJson(response, 404, { error: 'Not found.' })
    } catch (error) {
      if (error instanceof DashboardError) {
        sendJson(response, error.statusCode, { error: error.message })
        return
      }
      console.error('Bot profile dashboard request failed:', error)
      const details = error instanceof Error ? error.message : 'Unknown dashboard error.'
      sendJson(response, 502, { error: details })
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, HOST, () => {
      server.off('error', reject)
      resolve()
    })
  })

  const address = server.address()
  return { server, url: `http://${HOST}:${address.port}` }
}
