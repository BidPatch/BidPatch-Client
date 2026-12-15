import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEMO_ACCOUNT, DEMO_API_BASE_URL, DEMO_CANDIDATES } from '../extension/demo-data.mjs'
import { createImportService } from '../extension/import-service.mjs'
import { createDemoApi } from '../scripts/demo-api.mjs'

const webOrigin = 'http://localhost:5173'
const extensionOrigin = `chrome-extension://${'a'.repeat(32)}`
const credentials = { email: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password }

function request(path, { body, token, method = 'GET', origin = webOrigin, key } = {}) {
  const headers = new Headers({ Origin: origin })
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (key) headers.set('Idempotency-Key', key)
  if (body) headers.set('Content-Type', 'application/json')
  return new Request(new URL(path, DEMO_API_BASE_URL), {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  })
}

async function login(api) {
  const response = await api(request('auth/login', { method: 'POST', body: credentials }))
  assert.equal(response.status, 200)
  const session = await response.json()
  assert.equal(session.user.id, DEMO_ACCOUNT.id)
  return session.accessToken
}

test('demo notices follow the real extension transport and appear only when selected', async () => {
  const api = createDemoApi()
  const tabUrls = []
  const stored = new Map()
  const extension = createImportService({
    storage: {
      get: async (key) => ({ [key]: stored.get(key) }),
      set: async (entries) => Object.entries(entries).forEach(([key, value]) => stored.set(key, value)),
    },
    fetch: (url, options) => api(new Request(url, { ...options, headers: {
      ...Object.fromEntries(options.headers), Origin: extensionOrigin,
    } })),
    openTab: (url) => tabUrls.push(url),
    settings: { apiBaseUrl: DEMO_API_BASE_URL, webBaseUrl: `${webOrigin}/` },
  })

  const webToken = await login(api)
  const beforeImport = await api(request('tracked-notices', { token: webToken }))
  assert.deepEqual(await beforeImport.json(), { items: [], nextCursor: null })

  const loginResult = await extension.handle({ type: 'LOGIN', ...credentials })
  assert.equal(loginResult.ok, true)
  const { user, sessionId } = loginResult.state.session
  const selected = DEMO_CANDIDATES[0]
  const imported = await extension.handle({
    type: 'START_IMPORT', expectedUserId: user.id, expectedSessionId: sessionId, candidates: [selected],
  })
  assert.equal(imported.ok, true)
  assert.equal(imported.state.operation.phase, 'accepted')
  const url = new URL(tabUrls[0])
  assert.equal(url.origin, webOrigin)
  assert.ok(url.hash.startsWith('#/notices?'))
  const importId = new URLSearchParams(url.hash.split('?')[1]).get('importId')
  assert.equal(importId, imported.state.operation.importId)

  const response = await api(request(`tracked-notice-imports/${importId}`, { token: webToken }))
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  const result = await response.json()
  assert.equal(result.status, 'COMPLETED')
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].noticeNumber, selected.noticeNumber)
  assert.equal(result.items[0].outcome, 'TRACKED')
  assert.equal(result.items[0].observedRevision, selected.officialRevision)

  const notices = await api(request('tracked-notices?status=ACTIVE', { token: webToken }))
  const { items: [tracked], nextCursor } = await notices.json()
  assert.equal(nextCursor, null)
  assert.equal(tracked.latestVersion.title, selected.title)
  assert.equal(tracked.latestVersion.officialRevision, '001')
  assert.equal(result.items[0].confirmedRevision, tracked.latestVersion.officialRevision)
  assert.equal(result.items[0].collectedRevision, tracked.latestVersion.officialRevision)
  const detail = `tracked-notices/${result.items[0].trackedNoticeId}`
  const version = `?noticeVersionId=${tracked.latestVersion.id}`
  const reactPaths = [detail, `${detail}/versions`, `${detail}/review-results${version}`,
    `${detail}/checklist${version}`, `${detail}/documents`, `${detail}/changes`, `${detail}/submission-statuses${version}`]
  for (const path of reactPaths) {
    assert.equal((await api(request(path, { token: webToken }))).status, 200, path)
  }
})

test('an import key can be replayed safely but cannot be reused for a different demo selection', async () => {
  const api = createDemoApi()
  const token = await login(api)
  const [first, second] = DEMO_CANDIDATES
  const post = (candidate, key = 'import-key') => api(request('tracked-notice-imports', {
    method: 'POST', body: { candidates: [candidate] }, token, key,
  }))
  const original = await post(first)
  const retry = await post(first)
  const conflict = await post(second)
  assert.equal(original.status, 202)
  assert.equal(retry.status, 202)
  assert.deepEqual(await original.json(), await retry.json())
  assert.equal(original.headers.get('Location'), retry.headers.get('Location'))
  assert.equal(conflict.status, 409)
  assert.equal((await post({ noticeNumber: 'R26BK01503660' }, 'unknown-key')).status, 400)
  const secondReply = await post(second, 'second-key')
  assert.equal(secondReply.status, 202)
  const duplicate = await post(first, 'new-key')
  assert.equal(duplicate.status, 202)
  const list = await api(request('tracked-notices', { token }))
  assert.equal((await list.json()).items.length, 2)
})

test('the demo can refresh the latest login and logout revokes both clients', async () => {
  const api = createDemoApi()
  const signIn = async () => (await api(request('auth/login', { method: 'POST', body: credentials }))).json()
  const refresh = (refreshToken) => api(request('auth/refresh', { method: 'POST', body: { refreshToken } }))
  const first = await signIn()
  const second = await signIn()
  assert.equal((await refresh(first.refreshToken)).status, 401)
  assert.equal((await api(request('users/me', { token: first.accessToken }))).status, 200)
  const renewed = await refresh(second.refreshToken)
  assert.equal(renewed.status, 200)
  const { accessToken, refreshToken } = await renewed.json()
  assert.equal(refreshToken, undefined)
  assert.notEqual(accessToken, second.accessToken)
  assert.equal((await api(request('auth/logout', { method: 'POST', token: accessToken }))).status, 204)
  assert.equal((await api(request('users/me', { token: first.accessToken }))).status, 401)
  assert.equal((await refresh(second.refreshToken)).status, 401)
})

test('localhost React and the Chrome extension get CORS while unrelated sites are rejected', async () => {
  const api = createDemoApi()
  for (const origin of [webOrigin, extensionOrigin]) {
    const preflight = await api(request('tracked-notice-imports', { method: 'OPTIONS', origin }))
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin)
    assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /Idempotency-Key/)
  }
  const denied = await api(request('auth/login', { method: 'POST', body: credentials, origin: 'https://example.org' }))
  assert.equal(denied.status, 403)
  assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null)
  assert.throws(() => createDemoApi({ webOrigin: 'https://example.org' }))
})
