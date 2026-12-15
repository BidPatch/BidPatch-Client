import assert from 'node:assert/strict'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { DEMO_ACCOUNT, DEMO_API_BASE_URL, DEMO_CANDIDATES } from '../extension/demo-data.mjs'
import { createImportService } from '../extension/import-service.mjs'
import { createDemoApi } from '../scripts/demo-api.mjs'

class Element {
  children = []
  handlers = new Map()
  dataset = {}

  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = children }
  addEventListener(type, action) { this.handlers.set(type, action) }
  emit(type, target = this) { return this.handlers.get(type)({ target }) }
  querySelector() { return this.button ??= new Element() }
  querySelectorAll() {
    return this.children.flatMap((entry) => entry.type === 'checkbox' ? [entry] : entry.querySelectorAll())
  }
}

async function waitFor(condition) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return
    await pause(5)
  }
  assert.fail('demo popup never became ready')
}

test('demo popup registers the selected fixture and passes its result ID to the React route', async (context) => {
  const temp = await mkdtemp(join(tmpdir(), 'bidpatch-demo-test-'))
  context.after(() => rm(temp, { recursive: true, force: true }))
  const settings = { demo: true, apiBaseUrl: DEMO_API_BASE_URL, webBaseUrl: 'http://localhost:5173/' }
  await Promise.all([
    copyFile(new URL('../extension/popup.mjs', import.meta.url), join(temp, 'popup.mjs')),
    copyFile(new URL('../extension/demo-data.mjs', import.meta.url), join(temp, 'demo-data.mjs')),
    writeFile(join(temp, 'settings.mjs'), `export const SETTINGS = ${JSON.stringify(settings)}`),
  ])

  const api = createDemoApi()
  const tabs = []
  const sent = []
  const storage = new Map()
  const service = createImportService({
    settings,
    storage: {
      get: async (key) => ({ [key]: structuredClone(storage.get(key)) }),
      set: async (changes) => {
        for (const [key, value] of Object.entries(changes)) storage.set(key, structuredClone(value))
      },
    },
    fetch: (url, options) => api(new Request(url, options)),
    openTab: async (url) => tabs.push(url),
  })

  const elements = new Map()
  const field = (id) => {
    if (!elements.has(id)) elements.set(id, new Element())
    return elements.get(id)
  }
  globalThis.document = { getElementById: field, createElement: () => new Element() }
  let activeTabReads = 0
  globalThis.chrome = {
    storage: { onChanged: { addListener() {} } },
    runtime: { sendMessage: (message) => { sent.push(message); return service.handle(message) } },
    tabs: { query: async () => { activeTabReads += 1; return [] } },
  }
  context.after(() => { delete globalThis.document; delete globalThis.chrome })

  await import(pathToFileURL(join(temp, 'popup.mjs')).href)
  await waitFor(() => field('demo-login').hidden === false && field('notice-list').children.length === DEMO_CANDIDATES.length)
  assert.equal(field('demo-banner').hidden, false)
  assert.equal(field('login-form').hidden, true)
  assert.equal(field('open-g2b').hidden, true)
  assert.equal(field('notice-list').children.length, 2)

  await field('demo-login').emit('click')
  assert.equal(field('start-import').disabled, true)
  const [, selected] = field('notice-list').querySelectorAll()
  selected.checked = true
  field('notice-list').emit('change', selected)
  assert.equal(field('start-import').disabled, false)
  await field('start-import').emit('click')

  const noticeNumber = DEMO_CANDIDATES[1].noticeNumber
  assert.equal(activeTabReads, 1)
  assert.deepEqual(sent.find((message) => message.type === 'START_IMPORT').candidates, [{ noticeNumber }])
  assert.equal(tabs.length, 1)
  const [route, query] = new URL(tabs[0]).hash.slice(1).split('?')
  assert.equal(route, '/notices')
  const importId = new URLSearchParams(query).get('importId')
  assert.ok(importId)

  const webLogin = await api(new Request(new URL('auth/login', DEMO_API_BASE_URL), {
    method: 'POST', body: JSON.stringify({ email: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password }),
  }))
  assert.equal(webLogin.status, 200)
  const { accessToken } = await webLogin.json()
  const headers = { Authorization: `Bearer ${accessToken}`, Origin: 'http://localhost:5173' }
  const result = await api(new Request(new URL(`tracked-notice-imports/${importId}`, DEMO_API_BASE_URL), { headers }))
  const completed = await result.json()
  assert.equal(completed.status, 'COMPLETED')
  assert.deepEqual(completed.items.map(({ noticeNumber, outcome }) => [noticeNumber, outcome]), [[noticeNumber, 'TRACKED']])
  const tracked = await api(new Request(new URL('tracked-notices', DEMO_API_BASE_URL), { headers }))
  assert.deepEqual((await tracked.json()).items.map((item) => item.noticeNumber), [noticeNumber])
})
