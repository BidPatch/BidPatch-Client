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
const retryPending = (response) => ({ ...retryMessage, operationId: response.state.operation.operationId })
const retryResult = (importId, selected = candidates) => ({ ...retryMessage, importId, candidates: selected })
const prepareRetry = (importId) => ({ type: 'PREPARE_RETRY_IMPORT', importId })
const openResult = (importId) => ({ type: 'OPEN_RESULT', importId })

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

function actor(session) {
  return { expectedUserId: session?.user.id, expectedSessionId: session?.sessionId }
}

function setup({ sessionStorage = storage(), operationStorage = storage(), replies = [], openTab, timeoutMs = 250,
  clock = now, keyPrefix = 'key', config = settings } = {}) {
  const requests = []
  const tabs = []
  let keyCount = 0
  const { handle: send } = createImportService({
    storage: sessionStorage,
    operationStorage,
    settings: config,
    now: clock,
    timeoutMs,
    newKey: () => `${keyPrefix}-${++keyCount}`,
    async fetch(url, init) {
      requests.push({ url, ...init })
      const reply = replies.shift()
      if (typeof reply === 'function') return reply(url, init)
      return reply
    },
    async openTab(url, context) {
      tabs.push(url)
      return openTab?.(url, context)
    },
  })
  // Simulate the session last displayed by the popup, not the one loaded when the worker runs.
  let session = sessionStorage.snapshot()['bidpatch.import-state']?.session
  async function handle(message) {
    const response = await send({ ...actor(session), ...message })
    session = response.state.session
    return response
  }
  return { handle, send, requests, tabs, sessionStorage, operationStorage }
}

function lastOperation(operationStorage) {
  return Object.values(operationStorage.snapshot())[0].at(-1)
}

test('authenticates separately and submits only candidate IDs, then persists 202 acceptance before opening the web route', async () => {
  const sessionStorage = storage()
  const operationStorage = storage()
  const { handle, requests, tabs } = setup({
    sessionStorage,
    operationStorage,
    replies: [...loginResponses(), json({ importId: 'result-123', status: 'QUEUED', resultUrl: 'https://other.example/' }, 202)],
    openTab() {
      const operation = lastOperation(operationStorage)
      assert.equal(operation.phase, 'accepted')
      assert.equal(operation.importId, 'result-123')
    },
  })

  const loggedIn = await handle(loginMessage)
  assert.ok(loggedIn.state.session.sessionId)
  assert.deepEqual(loggedIn.state.session, { user: user(), expiresAt, sessionId: loggedIn.state.session.sessionId })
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
  assert.doesNotMatch(JSON.stringify(operationStorage.snapshot()), /private-token|private-refresh-token|test-password/u)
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

  const after = setup({ sessionStorage: before.sessionStorage, operationStorage: before.operationStorage,
    replies: [json({ importId: 'result-123' }, 202)] })
  const reopened = await after.handle({ type: 'GET_STATE' })
  assert.equal(reopened.state.operation.phase, 'retryable')
  const newImport = await after.handle({ type: 'START_IMPORT', candidates: [candidates[1]] })
  assert.equal(newImport.error.code, 'PRIOR_IMPORT_PENDING')
  const retry = await after.handle(retryPending(reopened))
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
    operationStorage: storage(before.operationStorage.snapshot()),
    replies: [json({ importId: 'same-import' }, 202)],
  })
  finishSending(new Response(null, { status: 503 }))
  await sending

  const state = await restarted.handle({ type: 'GET_STATE' })
  assert.equal(state.state.operation.phase, 'retryable')
  assert.equal(state.state.operation.error.code, 'IMPORT_INTERRUPTED')
  assert.equal((await restarted.handle(retryPending(state))).ok, true)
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
  const relogged = await handle(loginMessage)
  assert.equal(relogged.state.operation.phase, 'retryable')
  assert.equal((await handle(retryPending(relogged))).ok, true)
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
  assert.equal((await handle(retryPending(incomplete))).ok, true)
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
  await Promise.all([handle(openResult('result-123')), handle(openResult('result-123'))])
  assert.equal(requests.length, 4)
  assert.equal(tabs.length, 2)
})

test('selecting the same failed notice only reads its status until the retry is confirmed', async () => {
  const code = 'PROVIDER_UNAVAILABLE'
  const notice = { noticeNumber: candidates[0].noticeNumber.toLowerCase(), officialRevision: '003' }
  const selection = { type: 'START_IMPORT', candidates: [notice] }
  const failure = { importId: 'result-123', status: 'FAILED', failure: { code, retryable: true },
    items: [{ noticeNumber: candidates[0].noticeNumber, officialRevision: '003', outcome: 'FAILED', reasonCode: code }] }
  const { handle, requests, tabs } = setup({ replies: [
    ...loginResponses(), json({ importId: 'result-123' }, 202), json(failure), json(failure), json(failure),
    json({ importId: 'result-456' }, 202),
  ] })
  await handle(loginMessage)
  assert.equal((await handle(selection)).state.operation.importId, 'result-123')
  const found = await handle(selection)
  assert.equal(found.state.operation.importId, 'result-123')
  assert.equal(requests.length, 4)
  const preview = await handle(prepareRetry('result-123'))
  assert.deepEqual(preview.retryPlan.candidates, [candidates[0]])
  assert.equal(requests.length, 5)
  const retried = await handle(retryResult('result-123', preview.retryPlan.candidates))
  assert.equal(retried.ok, true)
  assert.equal(retried.state.operation.importId, 'result-456')
  const [first, lookup, , , second] = requests.slice(2)
  assert.equal(requests.length, 7)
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
  const original = { importId: 'result-123', status: 'PARTIAL_FAILED', failure: { code, retryable: true }, items: [
      { noticeNumber: candidates[0].noticeNumber, officialRevision: '004', outcome: 'TRACKED' },
      { noticeNumber: candidates[1].noticeNumber, officialRevision: '001', outcome: 'FAILED', reasonCode: code },
      { noticeNumber: permanent.noticeNumber, outcome: 'FAILED', reasonCode: 'PROVIDER_AUTH_REJECTED' },
  ] }
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'result-123' }, 202), json(original),
    json({ importId: 'result-456' }, 202),
    json(original), json(original),
  ] })
  await handle(loginMessage)
  await handle(selection)
  const retried = await handle(retryResult('result-123', [candidates[1]]))
  assert.equal(retried.ok, true)
  assert.equal(retried.state.operation.importId, 'result-456')
  assert.equal(retried.state.operation.candidateCount, 1)
  assert.deepEqual(JSON.parse(requests[4].body), { candidates: [candidates[1]] })
  assert.equal(requests[4].headers.get('Idempotency-Key'), 'key-2')

  const repeated = await handle(selection)
  assert.equal(repeated.state.operation.importId, 'result-123')
  assert.equal(repeated.state.operation.candidateCount, 3)
  assert.equal(repeated.state.operation.resultStatus, 'PARTIAL_FAILED')
  assert.equal(repeated.state.operation.retryExhausted, true)
  assert.equal(requests.length, 6)
  assert.equal(requests[5].method, 'GET')
  assert.equal(requests[5].url, `${settings.apiBaseUrl}tracked-notice-imports/result-123`)
  const pinned = await handle({ type: 'GET_STATE', importId: 'result-123' })
  assert.equal(pinned.state.operation.importId, 'result-123')
  const originalPreview = await handle(prepareRetry('result-123'))
  assert.equal(originalPreview.state.operation.importId, 'result-123')
  assert.equal(originalPreview.state.operation.retryExhausted, true)
  assert.equal(originalPreview.retryPlan, undefined)
  assert.equal(requests.at(-1).method, 'GET')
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
  const disconnected = await handle(retryResult('42', [notice]))
  assert.equal(disconnected.state.operation.phase, 'retryable')
  assert.equal(disconnected.error.code, 'NETWORK_ERROR')

  const accepted = await handle(retryPending(disconnected))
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
      const result = await handle(retryResult('result-123'))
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
      const { handle, requests, tabs, operationStorage } = setup({ replies: [
        ...loginResponses(), json({ importId: 'result-123' }, 202), reply,
      ] })
      await handle(loginMessage)
      await handle(startMessage)
      const checked = await handle(prepareRetry('result-123'))
      assert.equal(checked.state.operation.phase, 'accepted')
      assert.equal(checked.state.operation.importId, 'result-123')
      const operation = lastOperation(operationStorage)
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

  const expired = await handle(retryResult('result-123'))
  assert.equal(expired.error.code, 'AUTH_REQUIRED')
  assert.equal(expired.state.session, null)
  assert.equal(expired.state.operation.phase, 'accepted')
  assert.equal(expired.state.operation.importId, 'result-123')
  assert.equal((await handle(retryMessage)).error.code, 'AUTH_REQUIRED')
  assert.equal(requests.length, 5)
  assert.equal(requests[3].method, 'GET')
  assert.equal(requests[4].url, `${settings.apiBaseUrl}auth/refresh`)

  assert.equal((await handle(loginMessage)).state.operation.importId, 'result-123')
  const retried = await handle(retryResult('result-123'))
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
  assert.equal((await handle(openResult('result-123'))).ok, true)
  assert.equal(requests.length, 3)
  assert.equal(tabs.length, 2)
})

test('logout revokes the extension bearer and clears the authenticated session', async () => {
  const { handle, requests } = setup({ replies: [...loginResponses(), new Response(null, { status: 204 })] })
  await handle(loginMessage)
  assert.deepEqual(await handle({ type: 'LOGOUT' }), { ok: true, state: { session: null, operation: null } })
  assert.equal(requests[2].url, 'http://localhost:8080/api/v1/auth/logout')
  assert.equal(requests[2].headers.get('Authorization'), 'Bearer private-token-1')
  assert.equal(requests[2].credentials, 'omit')
})

test('a browser restart recovers a received request without a second job, even after reordering candidates', async () => {
  const jobs = new Map()
  function accept(_url, request) {
    const key = request.headers.get('Idempotency-Key')
    if (!jobs.has(key)) jobs.set(key, { importId: `stored-${jobs.size + 1}`, body: request.body })
    const job = jobs.get(key)
    assert.equal(request.body, job.body)
    return json({ importId: job.importId }, 202)
  }
  const first = setup({ replies: [...loginResponses(), (url, request) => {
    accept(url, request)
    throw new Error('Chrome closed before reading the response')
  }] })
  await first.handle(loginMessage)
  const unknown = await first.handle(startMessage)
  assert.equal(unknown.error.code, 'NETWORK_ERROR')

  const restarted = setup({ operationStorage: first.operationStorage, keyPrefix: 'after-restart',
    replies: [...loginResponses('user-2'), ...loginResponses(), accept] })
  assert.equal((await restarted.handle({ type: 'GET_STATE' })).state.operation, null)
  assert.equal((await restarted.handle(loginMessage)).state.operation, null)
  assert.equal((await restarted.handle(retryPending(unknown))).error.code, 'NOTHING_TO_RETRY')
  const restored = await restarted.handle(loginMessage)
  assert.equal(restored.state.operation.operationId, unknown.state.operation.operationId)
  const reordered = await restarted.handle({ ...startMessage, candidates: [...candidates].reverse() })
  assert.equal(reordered.state.operation.operationId, unknown.state.operation.operationId)
  assert.equal((await restarted.handle(retryMessage)).error.code, 'NOTHING_TO_RETRY')
  assert.equal(restarted.requests.length, 4)
  const accepted = await restarted.handle(retryPending(restored))
  assert.equal(accepted.state.operation.importId, 'stored-1')
  assert.equal(jobs.size, 1)
  assert.equal(restarted.requests[4].body, first.requests[2].body)
  assert.equal(restarted.requests[4].headers.get('Idempotency-Key'), 'key-1')
})

test('a response-storage failure still lets the same original key recover the operation', async () => {
  const durable = storage()
  let failWrite = false
  const operationStorage = {
    ...durable,
    set(update) {
      if (failWrite) throw new Error('storage temporarily unavailable')
      return durable.set(update)
    },
  }
  const { handle, requests } = setup({ operationStorage, replies: [
    ...loginResponses(), () => { failWrite = true; return json({ importId: 'same-42' }, 202) },
    json({ importId: 'same-42' }, 202),
  ] })
  await handle(loginMessage)
  const interrupted = await handle(startMessage)
  assert.equal(interrupted.error.code, 'STATE_UNAVAILABLE')
  assert.equal(interrupted.state.operation.phase, 'retryable')
  failWrite = false
  assert.equal((await handle(retryPending(interrupted))).state.operation.importId, 'same-42')
  assert.equal(requests[2].headers.get('Idempotency-Key'), requests[3].headers.get('Idempotency-Key'))
  assert.equal(requests[2].body, requests[3].body)
})

test('failure to persist a new request prevents sending it', async () => {
  const { handle, requests } = setup({ replies: loginResponses(), operationStorage: {
    ...storage(), set() { throw new Error('local write blocked') },
  } })
  await handle(loginMessage)
  assert.equal((await handle(startMessage)).error.code, 'STATE_UNAVAILABLE')
  assert.equal(requests.length, 2)
})

test('a disjoint import proceeds while a lost response stays recoverable and blocks only overlapping notices', async () => {
  const a = [candidates[0]]
  const b = [candidates[1]]
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), () => { throw new Error('connection lost') }, json({ importId: 'job-B' }, 202),
    json({ importId: 'job-A' }, 202),
  ] })
  await handle(loginMessage)
  const unknown = await handle({ ...startMessage, candidates: a })
  assert.deepEqual(unknown.state.operation.candidates, a)
  assert.equal((await handle({ ...startMessage, candidates: [{ ...a[0], officialRevision: '004' }] })).error.code,
    'PRIOR_IMPORT_PENDING')
  assert.equal(requests.length, 3)
  assert.equal((await handle({ ...startMessage, candidates: b })).state.operation.importId, 'job-B')
  const available = await handle({ type: 'GET_STATE' })
  assert.equal(available.state.operation.operationId, unknown.state.operation.operationId)
  assert.equal((await handle(retryPending(available))).state.operation.importId, 'job-A')
  assert.equal(requests[2].body, requests[4].body)
  assert.equal(requests[2].headers.get('Idempotency-Key'), requests[4].headers.get('Idempotency-Key'))
  assert.notEqual(requests[2].headers.get('Idempotency-Key'), requests[3].headers.get('Idempotency-Key'))
})

test('a queued account switch prevents sharing an earlier account’s in-flight candidate request', async () => {
  let notify
  let finish
  const reached = new Promise((resolve) => { notify = resolve })
  const reply = new Promise((resolve) => { finish = resolve })
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), () => { notify(); return reply },
    ...loginResponses('user-2', 'second-account-token'), json({ importId: 'job-other-account' }, 202),
  ] })
  await handle(loginMessage)
  const first = handle(startMessage)
  await reached
  const switched = handle(loginMessage)
  const second = handle(startMessage)
  finish(json({ importId: 'job-own-account' }, 202))
  assert.equal((await first).state.operation.importId, 'job-own-account')
  assert.equal((await switched).state.operation, null)
  assert.equal((await second).error.code, 'SESSION_CHANGED')
  assert.equal(requests.length, 5)
  assert.equal((await handle(startMessage)).state.operation.importId, 'job-other-account')
  assert.equal(requests[2].headers.get('Authorization'), 'Bearer private-token-1')
  assert.equal(requests[5].headers.get('Authorization'), 'Bearer second-account-token')
})

test('an operation in a different API or demo environment is invisible', async () => {
  const live = setup({ replies: [...loginResponses(), json({ importId: 'live-result' }, 202)] })
  await live.handle(loginMessage)
  await live.handle(startMessage)
  for (const config of [{ ...settings, demo: true }, { ...settings, apiBaseUrl: 'http://dev.example/api/v1/' }]) {
    const separate = setup({ operationStorage: live.operationStorage, config,
      replies: [...loginResponses(), new Response(null, { status: 404 })] })
    assert.equal((await separate.handle(loginMessage)).state.operation, null)
    assert.equal((await separate.handle(prepareRetry('live-result'))).error.code, 'RESULT_NOT_FOUND')
    assert.equal(separate.requests.length, 3)
    assert.equal(separate.requests[2].method, 'GET')
    assert.equal(separate.requests[2].url, config.apiBaseUrl + 'tracked-notice-imports/live-result')
    assert.deepEqual(separate.operationStorage.snapshot(), live.operationStorage.snapshot())
  }
})

test('an existing session-only request migrates without normalizing its already-sent bytes', async () => {
  const body = JSON.stringify({ candidates: [candidates[1], { noticeNumber: 'r26bk00000001', officialRevision: '3' }] })
  const sessionStorage = storage({ 'bidpatch.import-state': {
    session: { user: user(), accessToken: 'private-token', refreshToken: 'refresh-secret', expiresAt },
    operation: { userId: 'user-1', phase: 'retryable', key: 'original-key', body, candidateCount: 2 },
  } })
  const { handle, requests, operationStorage } = setup({ sessionStorage, replies: [json({ importId: 'existing' }, 202)] })
  const current = await handle({ type: 'GET_STATE' })
  assert.equal(current.state.operation.phase, 'retryable')
  assert.equal((await handle(retryPending(current))).state.operation.importId, 'existing')
  assert.equal(requests[0].body, body)
  assert.equal(requests[0].headers.get('Idempotency-Key'), 'original-key')
  assert.equal(lastOperation(operationStorage).body, body)
  assert.equal(sessionStorage.snapshot()['bidpatch.import-state'].operation, undefined)
})

test('same candidate set shares a queued operation regardless of input order and case', async () => {
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'one' }, 202), json({ importId: 'one', status: 'QUEUED' }),
    json({ importId: 'two' }, 202),
  ] })
  await handle(loginMessage)
  const reordered = { type: 'START_IMPORT', candidates: [candidates[1],
    { noticeNumber: candidates[0].noticeNumber.toLowerCase(), officialRevision: '3' }] }
  const [first, second] = await Promise.all([handle(startMessage), handle(reordered)])
  assert.equal(first.state.operation.importId, 'one')
  assert.equal(second.state.operation.importId, 'one')
  assert.equal((await handle(reordered)).state.operation.resultStatus, 'QUEUED')
  const changed = { ...reordered, candidates: [candidates[1], { ...candidates[0], officialRevision: '004' }] }
  assert.equal((await handle(changed)).state.operation.importId, 'two')
  assert.deepEqual(requests.slice(2).map(({ method }) => method), ['POST', 'GET', 'POST'])
})

test('retry of the explicit older import keeps every eligible row and reserves a single child job', async () => {
  const permanent = { noticeNumber: 'R26BK00000003', officialRevision: '002' }
  const unsubmitted = { noticeNumber: 'R26BK00000004' }
  const chosen = [...candidates, permanent, unsubmitted]
  const a = { importId: 'job-A', status: 'PARTIAL_FAILED', failure: { code: 'TIMEOUT', retryable: true },
    items: [
      { ...candidates[0], observedRevision: '003', outcome: 'FAILED', reasonCode: 'TIMEOUT', retryable: true },
      { ...candidates[1], observedRevision: null, outcome: 'FAILED', reasonCode: 'SAVE_FAILED', retryable: true },
      { ...permanent, observedRevision: '002', outcome: 'FAILED', reasonCode: 'TIMEOUT', retryable: false },
      { ...unsubmitted, observedRevision: null, outcome: 'TRACKED', retryable: false },
    ],
  }
  const source = { tabId: 3, documentId: 'initial-tab-document' }
  const contexts = []
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'job-A' }, 202), json({ importId: 'job-B' }, 202),
    json(a), json(a), json({ importId: 'job-A-retry' }, 202),
  ], openTab: (_url, context) => { contexts.push(context) } })
  await handle(loginMessage)
  await handle({ ...startMessage, candidates: chosen, source })
  await handle({ ...startMessage, candidates: [{ noticeNumber: 'R26BK00000008' }] })
  assert.equal((await handle(retryMessage)).error.code, 'NOTHING_TO_RETRY')
  const preview = await handle(prepareRetry('job-A'))
  assert.deepEqual(preview.retryPlan, { importId: 'job-A', candidates })
  assert.equal(requests.at(-1).method, 'GET')
  const confirm = retryResult('job-A', preview.retryPlan.candidates)
  const refreshedSource = { tabId: 4, documentId: 'retry-tab-document' }
  const [first, second] = await Promise.all([handle({ ...confirm, source: refreshedSource }), handle(confirm)])
  assert.equal(first.state.operation.importId, 'job-A-retry')
  assert.equal(second.state.operation.importId, 'job-A-retry')
  assert.equal((await handle(confirm)).state.operation.importId, 'job-A-retry')
  assert.deepEqual(requests.slice(2).map(({ method }) => method), ['POST', 'POST', 'GET', 'GET', 'POST'])
  assert.ok(requests.slice(2).filter(({ method }) => method === 'GET').every(({ url }) => url.endsWith('/job-A')))
  assert.deepEqual(JSON.parse(requests.at(-1).body), { candidates })
  assert.deepEqual(contexts.at(-1), { source: refreshedSource, importId: 'job-A-retry', userId: 'user-1' })
})

test('a changed retry plan requires confirmation again and never sends the newly discovered item', async () => {
  const a = { importId: 'job-A', status: 'PARTIAL_FAILED', failure: null, items: candidates.map((candidate) => ({
    noticeNumber: candidate.noticeNumber, observedRevision: candidate.officialRevision ?? null,
    outcome: 'FAILED', retryable: true,
  })) }
  const preview = { ...a, items: [a.items[0], { ...a.items[1], retryable: false }] }
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'job-A' }, 202), json(preview), json(a),
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  const approved = await handle(prepareRetry('job-A'))
  const changed = await handle(retryResult('job-A', approved.retryPlan.candidates))
  assert.equal(changed.error.code, 'RETRY_PLAN_CHANGED')
  assert.deepEqual(changed.retryPlan.candidates, candidates)
  assert.deepEqual(requests.slice(2).map(({ method }) => method), ['POST', 'GET', 'GET'])
})

test('a known config rejection and an uncertain server outage have different recovery behavior', async () => {
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ code: 'G2B_NOT_CONFIGURED' }, 503), new Response('<html>', { status: 503 }),
    json({ importId: 'eventual' }, 202),
  ] })
  await handle(loginMessage)
  const rejected = await handle(startMessage)
  assert.equal(rejected.error.code, 'G2B_NOT_CONFIGURED')
  assert.equal(rejected.state.operation.phase, 'failed')
  const uncertain = await handle({ type: 'START_IMPORT', candidates: [candidates[1]] })
  assert.equal(uncertain.error.code, 'SERVER_BUSY')
  assert.equal(uncertain.state.operation.phase, 'retryable')
  assert.equal((await handle(retryPending(uncertain))).state.operation.importId, 'eventual')
  assert.equal(requests[3].headers.get('Idempotency-Key'), requests[4].headers.get('Idempotency-Key'))
})

test('result 404 neither opens a dead link nor creates a new request until the next explicit selection', async () => {
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'gone' }, 202), json({ code: 'RESOURCE_NOT_FOUND' }, 404),
    json({ importId: 'new-selection' }, 202),
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  const stale = await handle(startMessage)
  assert.equal(stale.error.code, 'RESULT_NOT_FOUND')
  assert.equal(stale.state.operation.phase, 'stale')
  assert.equal(stale.state.operation.resultUrl, undefined)
  assert.equal((await handle(openResult('gone'))).error.code, 'RESULT_UNAVAILABLE')
  assert.equal((await handle(retryResult('gone'))).error.code, 'RESULT_NOT_FOUND')
  assert.deepEqual(requests.slice(2).map(({ method }) => method), ['POST', 'GET'])
  assert.equal((await handle(startMessage)).state.operation.importId, 'new-selection')
})

test('the worker enforces 100 unique candidates and refuses competing revisions even without the popup', async () => {
  const list = Array.from({ length: 101 }, (_, i) => ({ noticeNumber: `R26BK${String(i).padStart(8, '0')}` }))
  const { handle, requests } = setup({ replies: [...loginResponses(), json({ importId: 'hundred' }, 202)] })
  await handle(loginMessage)
  assert.equal((await handle({ type: 'START_IMPORT', candidates: list })).error.code, 'TOO_MANY_CANDIDATES')
  assert.equal((await handle({ type: 'START_IMPORT', candidates: [list[0], { ...list[0], officialRevision: '000' }] })).error.code,
    'INVALID_SELECTION')
  assert.equal(requests.length, 2)
  const accepted = await handle({ type: 'START_IMPORT', candidates: [list[0], ...list.slice(0, 100)] })
  assert.equal(accepted.state.operation.candidateCount, 100)
  assert.equal(JSON.parse(requests[2].body).candidates.length, 100)
})

test('a session is required even for the same user after signing in again', async () => {
  const { handle, send, requests } = setup({ replies: [
    ...loginResponses(), ...loginResponses(), json({ importId: 'fresh' }, 202),
  ] })
  const original = (await handle(loginMessage)).state.session
  const current = (await handle(loginMessage)).state.session
  assert.notEqual(original.sessionId, current.sessionId)
  for (const message of [startMessage, prepareRetry('job'), retryResult('job'), openResult('job')]) {
    assert.equal((await send(message)).error.code, 'SESSION_CHANGED')
    assert.equal((await send({ ...actor(current), ...message, expectedUserId: 'other' })).error.code, 'SESSION_CHANGED')
  }
  const stale = send({ ...actor(original), ...startMessage })
  const valid = send({ ...actor(current), ...startMessage })
  assert.equal((await stale).error.code, 'SESSION_CHANGED')
  assert.equal((await valid).state.operation.importId, 'fresh')
  assert.equal(requests.length, 5)
})

const failedPair = {
  importId: 'old-group', status: 'PARTIAL_FAILED',
  items: [
    { ...candidates[0], observedRevision: '003', outcome: 'FAILED', retryable: true },
    { ...candidates[1], observedRevision: null, outcome: 'TRACKED' },
  ],
}

test('an account change after persisting the request blocks the POST and clears the unsent operation', async () => {
  const sessionStorage = storage()
  const durable = storage()
  const another = setup({ replies: loginResponses('user-2', 'other-token') })
  await another.handle(loginMessage)
  const operationStorage = {
    ...durable,
    async set(update) {
      await durable.set(update)
      if (lastOperation(durable)?.phase === 'sending') await sessionStorage.set(another.sessionStorage.snapshot())
    },
  }
  const { handle, requests } = setup({ sessionStorage, operationStorage, replies: loginResponses() })
  await handle(loginMessage)
  const blocked = await handle(startMessage)
  assert.equal(blocked.error.code, 'SESSION_CHANGED')
  assert.equal(blocked.state.session.user.id, 'user-2')
  assert.equal(blocked.state.operation, null)
  assert.equal(lastOperation(durable), undefined)
  assert.equal(requests.length, 2)
})

test('a different session while confirming a retry cannot receive or submit the earlier account’s plan', async () => {
  const another = setup({ replies: loginResponses('user-2', 'other-token') })
  await another.handle(loginMessage)
  const { handle, requests, sessionStorage } = setup({ replies: [
    ...loginResponses(), json({ importId: 'old-group' }, 202), json(failedPair),
    async () => {
      await sessionStorage.set(another.sessionStorage.snapshot())
      return json(failedPair)
    },
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  const preview = await handle(prepareRetry('old-group'))
  const blocked = await handle(retryResult('old-group', preview.retryPlan.candidates))
  assert.equal(blocked.error.code, 'SESSION_CHANGED')
  assert.equal(blocked.state.session.user.id, 'user-2')
  assert.equal(blocked.state.operation, null)
  assert.equal(blocked.retryPlan, undefined)
  assert.deepEqual(requests.slice(2).map(request => request.method), ['POST', 'GET', 'GET'])
})

test('retry of an old batch excludes a notice later imported independently', async () => {
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'old-group' }, 202), json(failedPair),
    json({ importId: 'single' }, 202), json({ importId: 'single', status: 'COMPLETED',
      items: [{ ...failedPair.items[0], outcome: 'ALREADY_TRACKED' }] }),
    json(failedPair), json(failedPair),
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  const preview = await handle(prepareRetry('old-group'))
  assert.deepEqual(preview.retryPlan.candidates, [candidates[0]])
  const manual = { ...startMessage, candidates: [candidates[0]] }
  await handle(manual)
  assert.equal((await handle(manual)).state.operation.resultStatus, 'COMPLETED')
  const stale = await handle(retryResult('old-group', preview.retryPlan.candidates))
  assert.equal(stale.retryPlan, undefined)
  assert.equal(stale.state.operation.retryExhausted, true)
  const refreshed = await handle(prepareRetry('old-group'))
  assert.equal(refreshed.retryPlan, undefined)
  assert.equal(requests.filter(r => r.method === 'POST' && r.url.endsWith('/tracked-notice-imports')).length, 2)
})

test('only exact overlapping rows of a newer accepted import are removed from a retry', async () => {
  const original = { ...failedPair, status: 'FAILED', items: failedPair.items.map(row => ({
    ...row, outcome: 'FAILED', retryable: true,
  })) }
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'old-group' }, 202), json({ importId: 'single' }, 202),
    json(original), json(original), json({ importId: 'retry' }, 202),
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  await handle({ ...startMessage, candidates: [candidates[1], { ...candidates[0], officialRevision: '004' }] })
  const plan = (await handle(prepareRetry('old-group'))).retryPlan
  assert.deepEqual(plan.candidates, [candidates[0]])
  await handle(retryResult('old-group', plan.candidates))
  assert.deepEqual(JSON.parse(requests.at(-1).body).candidates, [candidates[0]])
})

test('a newly eligible row after a 404 gets its own retry instead of an unrelated accepted child', async () => {
  const failed = { ...failedPair, status: 'FAILED', items: failedPair.items.map(row => ({
    ...row, outcome: 'FAILED', retryable: true,
  })) }
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'old-group' }, 202), json({ importId: 'manual-B' }, 202),
    json(failed), json(failed), json({ importId: 'retry-A' }, 202),
    new Response(null, { status: 404 }),
    json(failed), json(failed), json({ importId: 'retry-B' }, 202),
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  const manualB = { ...startMessage, candidates: [candidates[1]] }
  await handle(manualB)
  const previewA = await handle(prepareRetry('old-group'))
  assert.deepEqual(previewA.retryPlan.candidates, [candidates[0]])
  const confirmA = retryResult('old-group', previewA.retryPlan.candidates)
  assert.equal((await handle(confirmA)).state.operation.importId, 'retry-A')

  assert.equal((await handle(manualB)).error.code, 'RESULT_NOT_FOUND')
  const previewB = await handle(prepareRetry('old-group'))
  assert.deepEqual(previewB.retryPlan.candidates, [candidates[1]])
  const confirmB = retryResult('old-group', previewB.retryPlan.candidates)
  assert.equal((await handle(confirmB)).state.operation.importId, 'retry-B')
  assert.equal(requests.at(-1).method, 'POST')
  assert.deepEqual(JSON.parse(requests.at(-1).body).candidates, [candidates[1]])
  assert.equal(requests.at(-1).headers.get('Idempotency-Key'), 'key-4')

  // A late duplicate confirmation still resolves to the job for that exact row.
  const sent = requests.length
  assert.equal((await handle(confirmB)).state.operation.importId, 'retry-B')
  assert.equal((await handle(confirmA)).state.operation.importId, 'retry-A')
  assert.equal(requests.length, sent)
})

test('a completed import can recheck only its UNVERIFIED items after explicit confirmation', async () => {
  const record = { ...failedPair, status: 'COMPLETED', items: [
    { ...failedPair.items[0], outcome: 'UNVERIFIED', retryable: null },
    failedPair.items[1],
  ] }
  const { handle, requests } = setup({ replies: [
    ...loginResponses(), json({ importId: 'old-group' }, 202), json(record), json(record), json(record),
    json({ importId: 'rechecked' }, 202),
  ] })
  await handle(loginMessage)
  await handle(startMessage)
  assert.equal((await handle(startMessage)).state.operation.hasUnverified, true)
  const preview = await handle(prepareRetry('old-group'))
  assert.equal(preview.retryPlan.hasUnverified, true)
  assert.deepEqual(preview.retryPlan.candidates, [candidates[0]])
  assert.equal(requests.length, 5)
  const retried = await handle(retryResult('old-group', preview.retryPlan.candidates))
  assert.equal(retried.state.operation.importId, 'rechecked')
  assert.equal(requests.at(-1).headers.get('Idempotency-Key'), 'key-2')
})

test('a new browser recovers only server-confirmed original selections and requires a fresh confirmation', async () => {
  const record = { ...failedPair, items: [
    { ...failedPair.items[0], officialRevision: '004', confirmedRevision: '004' },
    failedPair.items[1],
  ] }
  const { handle, requests, operationStorage } = setup({ replies: [
    ...loginResponses(), json(record), json(record), json({ importId: 'recovered' }, 202),
  ] })
  await handle(loginMessage)
  const preview = await handle(prepareRetry('old-group'))
  assert.deepEqual(preview.retryPlan.candidates, [candidates[0]])
  assert.equal(requests.at(-1).method, 'GET')
  assert.equal(requests.at(-1).headers.get('Authorization'), 'Bearer private-token-1')
  assert.doesNotMatch(JSON.stringify(operationStorage.snapshot()), /private-token|private-refresh/)
  const retry = await handle(retryResult('old-group', preview.retryPlan.candidates))
  assert.equal(retry.state.operation.importId, 'recovered')
  assert.deepEqual(requests.slice(2).map(r => r.method), ['GET', 'GET', 'POST'])
  assert.deepEqual(JSON.parse(requests.at(-1).body).candidates, [candidates[0]])
})

test('a retry with no local history never guesses the original selection or directly posts', async () => {
  for (const record of [
    { ...failedPair, items: [{ ...candidates[0], outcome: 'FAILED', retryable: true }] },
    { ...failedPair, items: [failedPair.items[0], failedPair.items[0]] },
    { ...failedPair, items: [{ ...failedPair.items[0], observedRevision: 'unknown' }] },
    { ...failedPair, importId: 'different-id' }, null, failedPair,
  ]) {
    const { handle, requests } = setup({ replies: [
      ...loginResponses(), record ? json(record) : new Response(null, { status: 404 }),
    ] })
    await handle(loginMessage)
    const result = await handle(retryResult('old-group', [candidates[0]]))
    assert.equal(requests.length, 3)
    assert.equal(requests[2].method, 'GET')
    if (record === failedPair) assert.deepEqual(result.retryPlan.candidates, [candidates[0]])
    else assert.equal(result.retryPlan, undefined)
  }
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
