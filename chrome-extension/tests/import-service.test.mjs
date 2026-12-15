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

function user(id = 'user-1') {
  return { id, name: '제안 담당자', email: 'bid@example.com' }
}

function json(data, status = 200) {
  return Response.json(data, { status })
}

function loginResponses(id = 'user-1', accessToken = 'private-token-1') {
  return [json({ accessToken, refreshToken: 'private-refresh-token', expiresAt }), json({ user: user(id) })]
}

function setup({ sessionStorage = storage(), replies = [], openTab, timeoutMs = 250, clock = now } = {}) {
  const requests = []
  const tabs = []
  let keyCount = 0
  const { handle } = createImportService({
    storage: sessionStorage,
    settings,
    now: clock,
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
    replies: [...loginResponses(), json({ importId: 'result-123', status: 'QUEUED', resultUrl: 'https://other.example/' }, 202)],
    openTab() {
      const [{ operation }] = Object.values(sessionStorage.snapshot())
      assert.equal(operation.phase, 'accepted')
      assert.equal(operation.importId, 'result-123')
    },
  })

  const loggedIn = await handle(loginMessage)
  assert.deepEqual(loggedIn.state.session, { user: user(), expiresAt })
  assert.equal(requests[0].url, 'http://localhost:8080/api/v1/auth/login')
  assert.deepEqual(JSON.parse(requests[0].body), { email: 'bid@example.com', password: 'test-password' })
  assert.equal(requests[0].headers.has('X-BidPatch-Client'), false)
  assert.equal(requests[0].credentials, 'omit')
  assert.equal(requests[1].url, 'http://localhost:8080/api/v1/users/me')
  assert.equal(requests[1].method, 'GET')
  assert.equal(requests[1].headers.get('Authorization'), 'Bearer private-token-1')
  assert.equal(requests[1].body, undefined)
  assert.doesNotMatch(JSON.stringify(loggedIn), /private-refresh-token|private-token/u)

  const result = await handle({ ...startMessage, candidates: [{ ...candidates[0], title: '내부 화면의 제목' }, ...candidates] })
  assert.deepEqual(result.state.operation, {
    phase: 'accepted', candidateCount: 2, importId: 'result-123', resultUrl: 'http://localhost:5173/#/notices?importId=result-123',
  })
  assert.equal(result.ok, true)
  const post = requests[2]
  assert.equal(post.url, 'http://localhost:8080/api/v1/tracked-notice-imports')
  assert.equal(post.headers.get('Authorization'), 'Bearer private-token-1')
  assert.equal(post.headers.get('Idempotency-Key'), 'key-1')
  assert.deepEqual(JSON.parse(post.body), { candidates })
  assert.equal(post.redirect, 'error')
  assert.equal(post.credentials, 'omit')
  assert.deepEqual(tabs, [result.state.operation.resultUrl])
  assert.doesNotMatch(JSON.stringify(result), /private-token|key-1|test-password/u)
  assert.doesNotMatch(JSON.stringify(sessionStorage.snapshot()), /test-password/u)
})

test('a rejected profile response leaves the login uncommitted', async () => {
  const [tokens] = loginResponses()
  const { handle, sessionStorage } = setup({ replies: [tokens, new Response(null, { status: 401 })] })
  const login = await handle(loginMessage)
  assert.equal(login.error.code, 'AUTH_REQUIRED')
  assert.equal(login.state.session, null)
  assert.deepEqual(sessionStorage.snapshot(), {})
})

test('a timed-out request uses the identical bytes and key after restarting the worker', async () => {
  const before = setup({
    timeoutMs: 10,
    replies: [...loginResponses(), (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
    })],
  })
  await before.handle(loginMessage)
  const timeout = await before.handle(startMessage)
  assert.equal(timeout.state.operation.phase, 'retryable')
  assert.equal(timeout.error.code, 'REQUEST_TIMEOUT')
  assert.equal(before.requests[2].signal.aborted, true)

  const after = setup({ sessionStorage: before.sessionStorage, replies: [json({ importId: 'result-123' }, 202)] })
  const reopened = await after.handle({ type: 'GET_STATE' })
  assert.equal(reopened.state.operation.phase, 'retryable')
  const newImport = await after.handle({ type: 'START_IMPORT', candidates: [candidates[1]] })
  assert.equal(newImport.error.code, 'PRIOR_IMPORT_PENDING')
  const retry = await after.handle(retryMessage)
  assert.equal(retry.state.operation.phase, 'accepted')
  assert.equal(after.requests.length, 1)
  assert.equal(after.requests[0].body, before.requests[2].body)
  assert.equal(after.requests[0].headers.get('Idempotency-Key'), before.requests[2].headers.get('Idempotency-Key'))
})

test('a worker restart during sending restores the pending request without a new key', async () => {
  let notifySending
  let finishSending
  const sent = new Promise((resolve) => { notifySending = resolve })
  const serverReply = new Promise((resolve) => { finishSending = resolve })
  const before = setup({ replies: [...loginResponses(), () => { notifySending(); return serverReply }] })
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
  assert.equal(restarted.requests[0].body, before.requests[2].body)
  assert.equal(restarted.requests[0].headers.get('Idempotency-Key'), before.requests[2].headers.get('Idempotency-Key'))
})

test('a revoked refresh token preserves the pending import for the original account', async () => {
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), new Response(null, { status: 401 }), new Response(null, { status: 401 }),
    ...loginResponses('user-1', 'private-token-2'),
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
  assert.equal(requests[6].headers.get('Authorization'), 'Bearer private-token-2')
  assert.equal(requests[6].headers.get('Idempotency-Key'), requests[2].headers.get('Idempotency-Key'))
  assert.equal(requests[6].body, requests[2].body)
})

test('refreshes an expired access token before sending the import', async () => {
  let time = now()
  const renewedExpiry = '2026-12-16T09:00:00Z'
  const { handle, requests } = setup({
    clock: () => time,
    replies: [...loginResponses(), json({ accessToken: 'private-token-2', expiresAt: renewedExpiry }),
      json({ importId: 'result-123' }, 202)],
  })
  await handle(loginMessage)
  time = Date.parse(expiresAt)
  const result = await handle(startMessage)
  assert.equal(result.ok, true)
  assert.equal(result.state.session.expiresAt, renewedExpiry)
  assert.equal(requests[2].url, 'http://localhost:8080/api/v1/auth/refresh')
  assert.deepEqual(JSON.parse(requests[2].body), { refreshToken: 'private-refresh-token' })
  assert.equal(requests[2].headers.has('Authorization'), false)
  assert.equal(requests[3].headers.get('Authorization'), 'Bearer private-token-2')
})

test('replays an import once after a 401 with the same body and idempotency key', async () => {
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), new Response(null, { status: 401 }),
    json({ accessToken: 'private-token-2', expiresAt }), new Response(null, { status: 401 }),
  ] })
  await handle(loginMessage)
  const result = await handle(startMessage)
  assert.equal(result.error.code, 'AUTH_REQUIRED')
  assert.equal(result.state.operation.phase, 'retryable')
  assert.equal(result.state.session, null)
  const [first, renewal, second] = requests.slice(2)
  assert.equal(requests.length, 5)
  assert.equal(renewal.url, 'http://localhost:8080/api/v1/auth/refresh')
  assert.equal(second.headers.get('Authorization'), 'Bearer private-token-2')
  assert.equal(first.headers.get('Idempotency-Key'), second.headers.get('Idempotency-Key'))
  assert.equal(first.body, second.body)
})

test('logging into another account clears the pending selection, and a new import uses a new key', async () => {
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), new Response(null, { status: 401 }), new Response(null, { status: 401 }),
    ...loginResponses('user-2', 'private-token-2'),
    json({ importId: 'result-456' }, 202),
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  const switched = await handle(loginMessage)
  assert.equal(switched.state.operation, null)
  assert.equal(switched.state.session.user.id, 'user-2')
  assert.equal((await handle(retryMessage)).error.code, 'NOTHING_TO_RETRY')
  assert.equal((await handle(startMessage)).ok, true)
  assert.equal(requests[6].headers.get('Authorization'), 'Bearer private-token-2')
  assert.notEqual(requests[6].headers.get('Idempotency-Key'), requests[2].headers.get('Idempotency-Key'))
})

test('incomplete 202 cannot open a tab and its retry reuses the same key', async () => {
  const { handle, requests, tabs } = setup({ replies: [
    ...loginResponses(), new Response('invalid JSON', { status: 202 }), json({ importId: 'result-123' }, 202),
  ] })
  await handle(loginMessage)
  const incomplete = await handle(startMessage)
  assert.equal(incomplete.error.code, 'INVALID_RESPONSE')
  assert.equal(incomplete.state.operation.phase, 'retryable')
  assert.equal(tabs.length, 0)
  assert.equal((await handle(retryMessage)).ok, true)
  assert.equal(requests[3].headers.get('Idempotency-Key'), requests[2].headers.get('Idempotency-Key'))
  assert.equal(tabs.length, 1)
})

test('a terminal API rejection cannot be retried as an uncertain request', async () => {
  const { handle, requests, tabs } = setup({ replies: [...loginResponses(), new Response(null, { status: 404 })] })
  await handle(loginMessage)
  const rejected = await handle(startMessage)
  assert.equal(rejected.error.code, 'IMPORT_UNAVAILABLE')
  assert.equal(rejected.state.operation.phase, 'failed')
  assert.equal((await handle(retryMessage)).error.code, 'NOTHING_TO_RETRY')
  assert.equal(requests.length, 3)
  assert.equal(tabs.length, 0)
})

test('duplicate clicks share the request and accepted result, while manual navigation does not submit again', async () => {
  const { handle, requests, tabs } = setup({ replies: [
    ...loginResponses(), json({ importId: 'result-123' }, 202), json({ importId: 'result-123', status: 'QUEUED' }),
  ] })
  await handle(loginMessage)
  const [first, second] = await Promise.all([handle(startMessage), handle(startMessage)])
  assert.deepEqual(second, first)
  assert.equal(requests.length, 3)
  const repeated = await handle(startMessage)
  assert.equal(repeated.ok, true)
  assert.equal(repeated.state.operation.importId, 'result-123')
  assert.equal(repeated.state.operation.resultStatus, 'QUEUED')
  assert.equal(requests.length, 4)
  assert.equal(requests[3].method, 'GET')
  assert.equal(tabs.length, 1)
  await Promise.all([handle({ type: 'OPEN_RESULT' }), handle({ type: 'OPEN_RESULT' })])
  assert.equal(requests.length, 4)
  assert.equal(tabs.length, 2)
})

test('selecting the same notice after a retriable server failure starts a new import', async () => {
  const code = 'PROVIDER_UNAVAILABLE'
  const notice = { noticeNumber: candidates[0].noticeNumber.toLowerCase(), officialRevision: '003' }
  const selection = { type: 'START_IMPORT', candidates: [notice] }
  const { handle, requests, tabs } = setup({ replies: [
    ...loginResponses(), json({ importId: 'result-123' }, 202),
    json({ importId: 'result-123', status: 'FAILED', failure: { code, retryable: true },
      items: [{ noticeNumber: candidates[0].noticeNumber, officialRevision: '003', outcome: 'FAILED', reasonCode: code }] }),
    json({ importId: 'result-456' }, 202),
  ] })
  await handle(loginMessage)
  assert.equal((await handle(selection)).state.operation.importId, 'result-123')
  const retried = await handle(selection)
  assert.equal(retried.ok, true)
  assert.equal(retried.state.operation.importId, 'result-456')
  const [first, lookup, second] = requests.slice(2)
  assert.equal(requests.length, 5)
  assert.equal(lookup.url, `${settings.apiBaseUrl}tracked-notice-imports/result-123`)
  assert.equal(lookup.method, 'GET')
  assert.equal(lookup.headers.get('Authorization'), 'Bearer private-token-1')
  assert.equal(lookup.headers.has('Idempotency-Key'), false)
  assert.equal(second.method, 'POST')
  assert.equal(second.body, first.body)
  assert.equal(first.headers.get('Idempotency-Key'), 'key-1')
  assert.equal(second.headers.get('Idempotency-Key'), 'key-2')
  assert.equal(tabs.length, 2)
  assert.match(tabs[1], /importId=result-456$/u)
})

test('retrying a partial failure sends only matching failed items and remembers the original selection', async () => {
  const permanent = { noticeNumber: 'R26BK00000003', officialRevision: '002' }
  const selection = { type: 'START_IMPORT', candidates: [...candidates, permanent] }
  const code = 'PROVIDER_UNAVAILABLE'
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'result-123' }, 202),
    json({ importId: 'result-123', status: 'PARTIAL_FAILED', failure: { code, retryable: true }, items: [
      { noticeNumber: candidates[0].noticeNumber, officialRevision: '004', outcome: 'TRACKED' },
      { noticeNumber: candidates[1].noticeNumber, officialRevision: '001', outcome: 'FAILED', reasonCode: code },
      { noticeNumber: permanent.noticeNumber, outcome: 'FAILED', reasonCode: 'PROVIDER_AUTH_REJECTED' },
    ] }),
    json({ importId: 'result-456' }, 202),
    json({ importId: 'result-456', status: 'RUNNING' }),
  ] })
  await handle(loginMessage)
  await handle(selection)
  const retried = await handle(retryMessage)
  assert.equal(retried.ok, true)
  assert.equal(retried.state.operation.importId, 'result-456')
  assert.equal(retried.state.operation.candidateCount, 1)
  assert.deepEqual(JSON.parse(requests[4].body), { candidates: [candidates[1]] })
  assert.equal(requests[4].headers.get('Idempotency-Key'), 'key-2')

  const repeated = await handle(selection)
  assert.equal(repeated.state.operation.importId, 'result-456')
  assert.equal(repeated.state.operation.resultStatus, 'RUNNING')
  assert.equal(requests.length, 6)
  assert.equal(requests[5].method, 'GET')
  assert.equal(requests[5].url, `${settings.apiBaseUrl}tracked-notice-imports/result-456`)
})

test('an interrupted new attempt reuses its own key without looking up the old import again', async () => {
  const notice = candidates[0]
  const code = 'PROVIDER_UNAVAILABLE'
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: '42' }, 202),
    json({ importId: '42', status: 'FAILED', failure: { code, retryable: true },
      items: [{ noticeNumber: notice.noticeNumber, outcome: 'FAILED', reasonCode: code }] }),
    () => { throw new Error('disconnected before response') },
    json({ importId: '43' }, 202),
  ] })
  await handle(loginMessage)
  assert.equal((await handle({ type: 'START_IMPORT', candidates: [notice] })).state.operation.importId, '42')
  const disconnected = await handle(retryMessage)
  assert.equal(disconnected.state.operation.phase, 'retryable')
  assert.equal(disconnected.error.code, 'NETWORK_ERROR')

  const accepted = await handle(retryMessage)
  assert.equal(accepted.state.operation.importId, '43')
  const attempts = requests.slice(2)
  assert.deepEqual(attempts.map(({ method }) => method), ['POST', 'GET', 'POST', 'POST'])
  assert.deepEqual(attempts.map(({ headers }) => headers.get('Idempotency-Key')), ['key-1', null, 'key-2', 'key-2'])
  assert.equal(attempts[2].body, attempts[3].body)
})

test('a completed import or permanent failure cannot be retried as a new import', async (t) => {
  for (const status of ['COMPLETED', 'FAILED', 'PARTIAL_FAILED']) {
    await t.test(status, async () => {
      const code = 'PROVIDER_AUTH_REJECTED'
      const failure = status === 'COMPLETED' ? null : { code, retryable: false }
      const { handle, requests, tabs } = setup({ replies: [
        ...loginResponses(), json({ importId: 'result-123' }, 202),
        json({ importId: 'result-123', status, failure, items: candidates.map(({ noticeNumber }, i) => ({
          noticeNumber,
          outcome: status === 'COMPLETED' || (status === 'PARTIAL_FAILED' && i === 0) ? 'TRACKED' : 'FAILED',
          reasonCode: code,
        })) }),
      ] })
      await handle(loginMessage)
      await handle(startMessage)
      const result = await handle(retryMessage)
      assert.equal(result.state.operation.importId, 'result-123')
      assert.equal(result.state.operation.resultStatus, status)
      assert.equal(requests.length, 4)
      assert.equal(requests[3].method, 'GET')
      assert.equal(tabs.length, 1)
    })
  }
})

test('an uncertain lookup does not replace the persisted accepted import', async (t) => {
  const code = 'PROVIDER_UNAVAILABLE'
  const failed = { status: 'FAILED', failure: { code, retryable: true } }
  const rejectedLookups = {
    'wrong result ID': json({ ...failed, importId: 'not-owned' }),
    'invalid response body': new Response('unavailable', { status: 200 }),
    'unrecognized status': json({ importId: 'result-123', status: 'UNKNOWN' }),
    'misaligned items': json({ ...failed, importId: 'result-123', items: [
      { noticeNumber: candidates[1].noticeNumber, outcome: 'FAILED', reasonCode: code },
      { noticeNumber: candidates[0].noticeNumber, outcome: 'FAILED', reasonCode: code },
    ] }),
    'network failure': () => { throw new Error('temporary connection failure') },
  }
  for (const [message, reply] of Object.entries(rejectedLookups)) {
    await t.test(message, async () => {
      const { handle, requests, tabs, sessionStorage } = setup({ replies: [
        ...loginResponses(), json({ importId: 'result-123' }, 202), reply,
      ] })
      await handle(loginMessage)
      await handle(startMessage)
      const checked = await handle(retryMessage)
      assert.equal(checked.state.operation.phase, 'accepted')
      assert.equal(checked.state.operation.importId, 'result-123')
      const [{ operation }] = Object.values(sessionStorage.snapshot())
      assert.equal(operation.key, 'key-1')
      assert.equal(requests.length, 4)
      assert.equal(requests[3].method, 'GET')
      assert.equal(tabs.length, 1)
    })
  }
})

test('a rejected refresh during result lookup lets the same account retry after signing in', async () => {
  const code = 'PROVIDER_UNAVAILABLE'
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'result-123' }, 202),
    new Response(null, { status: 401 }), new Response(null, { status: 401 }),
    ...loginResponses('user-1', 'private-token-2'),
    json({ importId: 'result-123', status: 'FAILED', failure: { code, retryable: true }, items: candidates.map(({ noticeNumber }) => ({
      noticeNumber, outcome: 'FAILED', reasonCode: code,
    })) }),
    json({ importId: 'result-456' }, 202),
  ] })
  await handle(loginMessage)
  await handle(startMessage)

  const expired = await handle(retryMessage)
  assert.equal(expired.error.code, 'AUTH_REQUIRED')
  assert.equal(expired.state.session, null)
  assert.equal(expired.state.operation.phase, 'accepted')
  assert.equal(expired.state.operation.importId, 'result-123')
  assert.equal((await handle(retryMessage)).error.code, 'AUTH_REQUIRED')
  assert.equal(requests.length, 5)
  assert.equal(requests[3].method, 'GET')
  assert.equal(requests[4].url, `${settings.apiBaseUrl}auth/refresh`)

  assert.equal((await handle(loginMessage)).state.operation.importId, 'result-123')
  const retried = await handle(retryMessage)
  assert.equal(retried.state.operation.importId, 'result-456')
  assert.equal(requests.length, 9)
  assert.equal(requests[7].method, 'GET')
  assert.equal(requests[7].headers.get('Authorization'), 'Bearer private-token-2')
  assert.equal(requests[8].headers.get('Authorization'), 'Bearer private-token-2')
  assert.equal(requests[8].headers.get('Idempotency-Key'), 'key-2')
})

test('an accepted result remains available after the automatic tab open fails', async () => {
  let attempts = 0
  const { handle, requests, tabs } = setup({
    replies: [...loginResponses(), json({ importId: 'result-123' }, 202)],
    openTab() { if (++attempts === 1) throw new Error('tab not created') },
  })
  await handle(loginMessage)
  const accepted = await handle(startMessage)
  assert.equal(accepted.error.code, 'RESULT_OPEN_FAILED')
  assert.equal(accepted.state.operation.phase, 'accepted')
  assert.equal(accepted.state.operation.importId, 'result-123')
  assert.equal((await handle({ type: 'OPEN_RESULT' })).ok, true)
  assert.equal(requests.length, 3)
  assert.equal(tabs.length, 2)
})

test('logout revokes the extension bearer and clears stored state', async () => {
  const { handle, requests } = setup({ replies: [...loginResponses(), new Response(null, { status: 204 })] })
  await handle(loginMessage)
  assert.deepEqual(await handle({ type: 'LOGOUT' }), { ok: true, state: { session: null, operation: null } })
  assert.equal(requests[2].url, 'http://localhost:8080/api/v1/auth/logout')
  assert.equal(requests[2].headers.get('Authorization'), 'Bearer private-token-1')
  assert.equal(requests[2].credentials, 'omit')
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
