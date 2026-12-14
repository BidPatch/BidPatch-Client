import assert from 'node:assert/strict'
import test from 'node:test'
import { createImportService } from '../extension/import-service.mjs'

const settings = {
  apiBaseUrl: 'http://localhost:8080/api/v1/',
  webBaseUrl: 'http://localhost:5173/',
}
const expiresAt = '2026-12-15T09:00:00Z'
const now = () => Date.parse('2026-12-14T09:00:00Z')
const candidates = [{ noticeNumber: 'R26BK00000001', officialRevision: '003' }, { noticeNumber: 'R26BK00000002' }]
const loginMessage = { type: 'LOGIN', email: ' bid@example.com ', password: 'test-password' }
const startMessage = { type: 'START_IMPORT', candidates }
const retryMessage = { type: 'RETRY_IMPORT' }

function storage(initial = {}) {
  let state = structuredClone(initial)
  return {
    async get(key) { return { [key]: structuredClone(state[key]) } },
    async set(update) { state = { ...state, ...structuredClone(update) } },
    snapshot: () => structuredClone(state),
  }
}

function session(id = 'user-1', accessToken = 'private-token-1') {
  return { user: { id, name: '제안 담당자', email: 'bid@example.com' }, accessToken, expiresAt }
}

function json(data, status = 200) {
  return Response.json(data, { status })
}

function setup({ sessionStorage = storage(), replies = [], openTab, timeoutMs = 250 } = {}) {
  const requests = []
  const tabs = []
  let keyCount = 0
  const { handle } = createImportService({
    storage: sessionStorage,
    settings,
    now,
    timeoutMs,
    newKey: () => `key-${++keyCount}`,
    async fetch(url, init) {
      requests.push({ url, ...init })
      const reply = replies.shift()
      if (typeof reply === 'function') return reply(url, init)
      return reply
    },
    async openTab(url) {
      tabs.push(url)
      return openTab?.(url)
    },
  })
  return { handle, requests, tabs, sessionStorage }
}

test('authenticates separately and submits only candidate IDs, then persists 202 acceptance before opening the web route', async () => {
  const sessionStorage = storage()
  const { handle, requests, tabs } = setup({
    sessionStorage,
    replies: [json(session()), json({ importId: 'result-123', status: 'QUEUED', resultUrl: 'https://other.example/' }, 202)],
    openTab() {
      const [{ operation }] = Object.values(sessionStorage.snapshot())
      assert.equal(operation.phase, 'accepted')
      assert.equal(operation.importId, 'result-123')
    },
  })

  const loggedIn = await handle(loginMessage)
  assert.deepEqual(loggedIn.state.session, { user: session().user, expiresAt })
  assert.equal(requests[0].url, 'http://localhost:8080/api/v1/auth/login')
  assert.deepEqual(JSON.parse(requests[0].body), { email: 'bid@example.com', password: 'test-password' })
  assert.equal(requests[0].headers.has('X-BidPatch-Client'), false)
  assert.equal(requests[0].credentials, 'omit')

  const result = await handle({ ...startMessage, candidates: [{ ...candidates[0], title: '내부 화면의 제목' }, ...candidates] })
  assert.deepEqual(result.state.operation, {
    phase: 'accepted', candidateCount: 2, importId: 'result-123', resultUrl: 'http://localhost:5173/#/notices?importId=result-123',
  })
  assert.equal(result.ok, true)
  assert.equal(requests[1].url, 'http://localhost:8080/api/v1/tracked-notice-imports')
  assert.equal(requests[1].headers.get('Authorization'), 'Bearer private-token-1')
  assert.equal(requests[1].headers.get('Idempotency-Key'), 'key-1')
  assert.deepEqual(JSON.parse(requests[1].body), { candidates })
  assert.equal(requests[1].redirect, 'error')
  assert.equal(requests[1].credentials, 'omit')
  assert.deepEqual(tabs, [result.state.operation.resultUrl])
  assert.doesNotMatch(JSON.stringify(result), /private-token|key-1|test-password/u)
  assert.doesNotMatch(JSON.stringify(sessionStorage.snapshot()), /test-password/u)
})

test('a timed-out request uses the identical bytes and key after restarting the worker', async () => {
  const before = setup({
    timeoutMs: 10,
    replies: [json(session()), (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
    })],
  })
  await before.handle(loginMessage)
  const timeout = await before.handle(startMessage)
  assert.equal(timeout.state.operation.phase, 'retryable')
  assert.equal(timeout.error.code, 'REQUEST_TIMEOUT')
  assert.equal(before.requests[1].signal.aborted, true)

  const after = setup({ sessionStorage: before.sessionStorage, replies: [json({ importId: 'result-123' }, 202)] })
  const reopened = await after.handle({ type: 'GET_STATE' })
  assert.equal(reopened.state.operation.phase, 'retryable')
  const newImport = await after.handle({ type: 'START_IMPORT', candidates: [candidates[1]] })
  assert.equal(newImport.error.code, 'PRIOR_IMPORT_PENDING')
  const retry = await after.handle(retryMessage)
  assert.equal(retry.state.operation.phase, 'accepted')
  assert.equal(after.requests.length, 1)
  assert.equal(after.requests[0].body, before.requests[1].body)
  assert.equal(after.requests[0].headers.get('Idempotency-Key'), before.requests[1].headers.get('Idempotency-Key'))
})

test('a worker restart during sending restores the pending request without a new key', async () => {
  let notifySending
  let finishSending
  const sent = new Promise((resolve) => { notifySending = resolve })
  const serverReply = new Promise((resolve) => { finishSending = resolve })
  const before = setup({ replies: [json(session()), () => { notifySending(); return serverReply }] })
  await before.handle(loginMessage)
  const sending = before.handle(startMessage)
  await sent
  assert.equal((await before.handle({ type: 'GET_STATE' })).state.operation.phase, 'sending')

  const restarted = setup({
    sessionStorage: storage(before.sessionStorage.snapshot()),
    replies: [json({ importId: 'same-import' }, 202)],
  })
  finishSending(new Response(null, { status: 503 }))
  await sending

  const state = await restarted.handle({ type: 'GET_STATE' })
  assert.equal(state.state.operation.phase, 'retryable')
  assert.equal(state.state.operation.error.code, 'IMPORT_INTERRUPTED')
  assert.equal((await restarted.handle(retryMessage)).ok, true)
  assert.equal(restarted.requests[0].body, before.requests[1].body)
  assert.equal(restarted.requests[0].headers.get('Idempotency-Key'), before.requests[1].headers.get('Idempotency-Key'))
})

test('a 401 preserves pending import for the original account and uses the new bearer token after login', async () => {
  const { handle, requests } = setup({ replies: [
    json(session()), new Response(null, { status: 401 }), json(session('user-1', 'private-token-2')),
    json({ importId: 'result-123' }, 202),
  ] })
  await handle(loginMessage)
  const expired = await handle(startMessage)
  assert.equal(expired.state.session, null)
  assert.equal(expired.error.code, 'AUTH_REQUIRED')
  assert.equal(expired.state.operation.phase, 'retryable')
  assert.equal((await handle(retryMessage)).error.code, 'AUTH_REQUIRED')
  assert.equal((await handle(loginMessage)).state.operation.phase, 'retryable')
  assert.equal((await handle(retryMessage)).ok, true)
  assert.equal(requests[3].headers.get('Authorization'), 'Bearer private-token-2')
  assert.equal(requests[3].headers.get('Idempotency-Key'), requests[1].headers.get('Idempotency-Key'))
  assert.equal(requests[3].body, requests[1].body)
})

test('logging into another account clears the pending selection, and a new import uses a new key', async () => {
  const { handle, requests } = setup({ replies: [
    json(session()), new Response(null, { status: 401 }), json(session('user-2', 'private-token-2')),
    json({ importId: 'result-456' }, 202),
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  const switched = await handle(loginMessage)
  assert.equal(switched.state.operation, null)
  assert.equal(switched.state.session.user.id, 'user-2')
  assert.equal((await handle(retryMessage)).error.code, 'NOTHING_TO_RETRY')
  assert.equal((await handle(startMessage)).ok, true)
  assert.equal(requests[3].headers.get('Authorization'), 'Bearer private-token-2')
  assert.notEqual(requests[3].headers.get('Idempotency-Key'), requests[1].headers.get('Idempotency-Key'))
})

test('incomplete 202 cannot open a tab and its retry reuses the same key', async () => {
  const { handle, requests, tabs } = setup({ replies: [
    json(session()), new Response('invalid JSON', { status: 202 }), json({ importId: 'result-123' }, 202),
  ] })
  await handle(loginMessage)
  const incomplete = await handle(startMessage)
  assert.equal(incomplete.error.code, 'INVALID_RESPONSE')
  assert.equal(incomplete.state.operation.phase, 'retryable')
  assert.equal(tabs.length, 0)
  assert.equal((await handle(retryMessage)).ok, true)
  assert.equal(requests[2].headers.get('Idempotency-Key'), requests[1].headers.get('Idempotency-Key'))
  assert.equal(tabs.length, 1)
})

test('a terminal API rejection cannot be retried as an uncertain request', async () => {
  const { handle, requests, tabs } = setup({ replies: [json(session()), new Response(null, { status: 404 })] })
  await handle(loginMessage)
  const rejected = await handle(startMessage)
  assert.equal(rejected.error.code, 'IMPORT_UNAVAILABLE')
  assert.equal(rejected.state.operation.phase, 'failed')
  assert.equal((await handle(retryMessage)).error.code, 'NOTHING_TO_RETRY')
  assert.equal(requests.length, 2)
  assert.equal(tabs.length, 0)
})

test('duplicate clicks share the request and accepted result, while manual navigation does not submit again', async () => {
  const { handle, requests, tabs } = setup({ replies: [json(session()), json({ importId: 'result-123' }, 202)] })
  await handle(loginMessage)
  const [first, second] = await Promise.all([handle(startMessage), handle(startMessage)])
  assert.deepEqual(second, first)
  assert.deepEqual(await handle(startMessage), first)
  assert.equal(requests.length, 2)
  assert.equal(tabs.length, 1)
  await Promise.all([handle({ type: 'OPEN_RESULT' }), handle({ type: 'OPEN_RESULT' })])
  assert.equal(requests.length, 2)
  assert.equal(tabs.length, 2)
})

test('an accepted result remains available after the automatic tab open fails', async () => {
  let attempts = 0
  const { handle, requests, tabs } = setup({
    replies: [json(session()), json({ importId: 'result-123' }, 202)],
    openTab() { if (++attempts === 1) throw new Error('tab not created') },
  })
  await handle(loginMessage)
  const accepted = await handle(startMessage)
  assert.equal(accepted.error.code, 'RESULT_OPEN_FAILED')
  assert.equal(accepted.state.operation.phase, 'accepted')
  assert.equal(accepted.state.operation.importId, 'result-123')
  assert.equal((await handle({ type: 'OPEN_RESULT' })).ok, true)
  assert.equal(requests.length, 2)
  assert.equal(tabs.length, 2)
})

test('logout revokes the extension bearer and clears stored state', async () => {
  const { handle, requests } = setup({ replies: [json(session()), new Response(null, { status: 204 })] })
  await handle(loginMessage)
  assert.deepEqual(await handle({ type: 'LOGOUT' }), { ok: true, state: { session: null, operation: null } })
  assert.equal(requests[1].url, 'http://localhost:8080/api/v1/auth/logout')
  assert.equal(requests[1].headers.get('Authorization'), 'Bearer private-token-1')
  assert.equal(requests[1].credentials, 'omit')
})

test('the background worker responds asynchronously to the exact extension popup only', async () => {
  let listener
  const extensionBase = 'chrome-extension://extension-id/'
  globalThis.chrome = {
    storage: { session: storage() },
    runtime: {
      id: 'extension-id',
      getURL: (path) => extensionBase + path,
      onMessage: { addListener: (callback) => { listener = callback } },
    },
  }
  try {
    await import('../extension/background.mjs')
    const getState = { type: 'GET_STATE' }
    const blocked = () => assert.fail('unexpected response to non-popup message')
    assert.equal(listener(getState, { id: 'extension-id', url: 'https://www.g2b.go.kr/' }, blocked), undefined)
    assert.equal(listener(getState, { id: 'extension-id', url: `${extensionBase}popup.html?x=1` }, blocked), undefined)
    assert.equal(listener(getState, { id: 'other-id', url: `${extensionBase}popup.html` }, blocked), undefined)
    const result = await new Promise((resolve) => {
      const keepAlive = listener(getState, { id: 'extension-id', url: `${extensionBase}popup.html` }, resolve)
      assert.equal(keepAlive, true)
    })
    assert.deepEqual(result, { ok: true, state: { session: null, operation: null } })
  } finally {
    delete globalThis.chrome
  }
})
