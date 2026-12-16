import assert from 'node:assert/strict'
import test from 'node:test'
import { dashboardSocketUrl, defaultTrainerUrl, deriveDashboardUrl } from '../training/web/trainer_urls.js'

test('Codespaces game uses the forwarded secure trainer websocket', () => {
  assert.equal(
    defaultTrainerUrl({ hostname: 'super-duper-space-potato-5173.app.github.dev' }),
    'wss://super-duper-space-potato-8765.app.github.dev',
  )
})

test('local game uses the local trainer websocket', () => {
  assert.equal(defaultTrainerUrl({ hostname: 'localhost' }), 'ws://127.0.0.1:8765')
})

test('Codespaces dashboard uses the adjacent forwarded port without a raw port suffix', () => {
  const result = new URL(deriveDashboardUrl(
    'wss://super-duper-space-potato-8765.app.github.dev',
    'best',
  ))
  assert.equal(result.href, 'https://super-duper-space-potato-8766.app.github.dev/training/dashboard/index.html?ws=wss%3A%2F%2Fsuper-duper-space-potato-8765.app.github.dev&focus=best')
})

test('local dashboard uses the next local port', () => {
  const result = new URL(deriveDashboardUrl('ws://127.0.0.1:8765'))
  assert.equal(result.origin, 'http://127.0.0.1:8766')
  assert.equal(result.pathname, '/training/dashboard/index.html')
})

test('standalone Codespaces dashboard derives its trainer host', () => {
  assert.equal(
    dashboardSocketUrl({ href: 'https://super-duper-space-potato-8766.app.github.dev/training/dashboard/index.html', hostname: 'super-duper-space-potato-8766.app.github.dev', protocol: 'https:', port: '' }),
    'wss://super-duper-space-potato-8765.app.github.dev',
  )
})

test('dashboard honors an explicit trainer websocket URL', () => {
  assert.equal(
    dashboardSocketUrl({ href: 'https://example.test/?ws=wss%3A%2F%2Ftrainer.example.test', hostname: 'example.test', protocol: 'https:', port: '' }),
    'wss://trainer.example.test',
  )
})
