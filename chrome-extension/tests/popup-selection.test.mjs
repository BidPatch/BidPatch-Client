import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { build } from '../scripts/build.mjs'
import { createImportService } from '../extension/import-service.mjs'

const tab = { id: 10, windowId: 20, url: 'https://www.g2b.go.kr/my-bids', status: 'complete' }
const state = {
  session: { user: { id: '25', email: 'demo@example.com' }, sessionId: 'first-session' },
  operation: { phase: 'accepted', importId: 'B', candidateCount: 1, resultStatus: 'PARTIAL_FAILED' },
}
const binding = { expectedUserId: state.session.user.id, expectedSessionId: state.session.sessionId }

class Element {
  children = []
  handlers = new Map()
  dataset = {}

  append(...children) { this.children.push(...children) }
  replaceChildren(...children) { this.children = children }
  addEventListener(type, handler) { this.handlers.set(type, handler) }
  emit(type, target = this) { return this.handlers.get(type)({ target }) }
  querySelector() { return this.button ??= new Element() }
  querySelectorAll() {
    return this.children.flatMap((child) => child.type === 'checkbox' ? [child] : child.querySelectorAll())
  }
}

const candidate = (number, revision = '001') => ({ noticeNumber: `R26BK${String(number).padStart(8, '0')}`, officialRevision: revision })

async function waitFor(condition) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return
    await setTimeout(5)
  }
  assert.fail('popup never became ready')
}

async function mountPopup(context, { candidates = [candidate(1), candidate(2)], retryId = '', service } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'bidpatch-popup-test-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const folder = await build({ outputRoot: directory, env: {}, demo: false })

  const elements = new Map()
  const field = (id) => {
    if (!elements.has(id)) elements.set(id, new Element())
    return elements.get(id)
  }
  const sent = []
  const browser = {
    candidates,
    documentId: 'bids-document',
    viewContext: 'bids-table',
    reads: 0,
    failedRead: null,
    query: () => [tab],
    async message(message) {
      if (service) return service.handle(message)
      if (message.type === 'PREPARE_RETRY_IMPORT') {
        return {
          ok: true,
          state: { ...state, operation: { ...state.operation, importId: message.importId } },
          retryPlan: { importId: message.importId, candidates: [candidate(8)] },
        }
      }
      return { ok: true, state }
    },
  }
  globalThis.location = { search: retryId ? `?retryImportId=${encodeURIComponent(retryId)}` : '' }
  globalThis.document = { getElementById: field, createElement: () => new Element() }
  globalThis.chrome = {
    storage: { onChanged: { addListener(listener) { browser.changed = listener } } },
    runtime: { sendMessage: (message) => { sent.push(message); return browser.message(message) } },
    tabs: { query: async () => {
      browser.reads += 1
      if (browser.reads === browser.failedRead) throw new Error('active tab lookup failed')
      return browser.query()
    } },
    scripting: { executeScript: async ({ target, func }) => {
      if (target.documentIds && !target.documentIds.includes(browser.documentId)) throw new Error('document was replaced')
      return [{
        frameId: 0,
        documentId: browser.documentId,
        result: func ? true : { status: 'READY', candidates: browser.candidates, skipped: 0, viewContext: browser.viewContext },
      }]
    } },
  }
  context.after(() => { delete globalThis.document; delete globalThis.chrome; delete globalThis.location })
  await import(pathToFileURL(join(directory, folder, 'popup.mjs')).href)
  await waitFor(() => retryId ? field('retry-items').children.length :
    field('notice-list').children.length === candidates.length && field('login-form').hidden)

  const checkboxes = () => field('notice-list').querySelectorAll()
  function check(index) {
    const checkbox = checkboxes()[index]
    checkbox.checked = true
    field('notice-list').emit('change', checkbox)
    return checkbox
  }

  return { browser, check, checkboxes, field, sent }
}

test('keeps exact selections during a reread and drops just the changed revision', async (context) => {
  const { browser, check, checkboxes, field, sent } = await mountPopup(context)
  check(0)
  check(1)
  await field('read-again').emit('click')
  assert.deepEqual(checkboxes().map(({ checked }) => checked), [true, true])
  browser.candidates = [candidate(1, '002'), candidate(2)]
  await field('read-again').emit('click')
  assert.deepEqual(checkboxes().map(({ checked }) => checked), [false, true])
  await field('start-import').emit('click')
  assert.deepEqual(sent.filter(({ type }) => type === 'START_IMPORT'), [
    { type: 'START_IMPORT', ...binding, sourceTabId: tab.id, candidates: [candidate(2)] },
  ])
})

test('sends nothing if the last tab lookup fails after reading the selected rows', async (context) => {
  const { browser, check, field, sent } = await mountPopup(context)
  check(0)
  browser.failedRead = browser.reads + 2
  await field('start-import').emit('click')
  assert.ok(!sent.some(({ type }) => type === 'START_IMPORT'))
  assert.equal(field('start-import').disabled, true)
})

test('rejects a tab switch or a reload into a new document at the same URL', async (context) => {
  const { browser, check, field, sent } = await mountPopup(context)
  check(0)
  browser.documentId = 'new-document'
  await field('start-import').emit('click')
  await field('read-again').emit('click')
  check(0)
  browser.query = () => [{ ...tab, id: 100 }]
  await field('start-import').emit('click')
  assert.ok(!sent.some(({ type }) => type === 'START_IMPORT'))
})

test('detects a same-URL reload between rereading the rows and the final browser check', async (context) => {
  const { browser, check, field, sent } = await mountPopup(context)
  check(0)
  const finalRead = browser.reads + 2
  browser.query = () => {
    if (browser.reads === finalRead) browser.documentId = 'late-reload'
    return [tab]
  }
  await field('start-import').emit('click')
  assert.ok(!sent.some(({ type }) => type === 'START_IMPORT'))
})

test('caps the selection at 100 and permits a revision replacement at that limit', async (context) => {
  const candidates = Array.from({ length: 101 }, (_, index) => candidate(index + 1))
  candidates.push(candidate(1, '003'))
  const { check, checkboxes, field, sent } = await mountPopup(context, { candidates })
  for (let index = 0; index < 100; index += 1) check(index)
  assert.equal(check(100).checked, false)
  assert.equal(check(101).checked, true)
  assert.equal(checkboxes()[0].checked, false)
  assert.match(field('selection-limit').textContent, /최대 100건/)
  await field('start-import').emit('click')
  const [request] = sent.filter(({ type }) => type === 'START_IMPORT')
  assert.equal(request.candidates.length, 100)
  assert.ok(request.candidates.some(({ noticeNumber, officialRevision }) => noticeNumber === candidates[0].noticeNumber && officialRevision === '003'))
})

test('previews the result URL target A without retrying the more recent B and sends A only after confirmation', async (context) => {
  const { browser, field, sent } = await mountPopup(context, { retryId: 'A' })
  assert.equal(field('notice-panel').hidden, true)
  assert.equal(browser.reads, 0)
  assert.equal(field('retry-items').children[0].textContent, `${candidate(8).noticeNumber} · 차수 001`)
  assert.deepEqual(sent.filter(({ type }) => type.includes('RETRY')), [{ type: 'PREPARE_RETRY_IMPORT', ...binding, importId: 'A' }])
  await field('retry').emit('click')
  assert.deepEqual(sent.at(-1), { type: 'RETRY_IMPORT', ...binding, importId: 'A', candidates: [candidate(8)] })
})

test('retains an explicitly confirmed retry target even after a lost response or a different pending job', async (context) => {
  const { browser, field, sent } = await mountPopup(context, { retryId: 'A' })
  let attempts = 0
  browser.message = async () => {
    attempts += 1
    const error = { code: attempts === 1 ? 'REQUEST_TIMEOUT' : 'PRIOR_IMPORT_PENDING', message: 'Retry is pending' }
    return { ok: false, error, state: { ...state, operation: {
      phase: 'retryable', operationId: attempts === 1 ? 'A-child' : 'B-pending', error,
    } } }
  }
  await field('retry').emit('click')
  assert.match(field('operation-status').textContent, /가져오기 A/)
  assert.equal(field('connection-error').textContent, 'Retry is pending')
  await field('retry').emit('click')
  assert.match(field('operation-status').textContent, /가져오기 A/)
  assert.deepEqual(sent.filter(({ type }) => type === 'RETRY_IMPORT'), [
    { type: 'RETRY_IMPORT', ...binding, importId: 'A', candidates: [candidate(8)] },
    { type: 'RETRY_IMPORT', ...binding, importId: 'A', candidates: [candidate(8)] },
  ])
})

test('changing accounts or signing in again clears selections and retry previews', async (context) => {
  const { browser, check, checkboxes, field, sent } = await mountPopup(context)
  check(0)
  await field('retry').emit('click')
  assert.equal(field('retry-items').hidden, false)
  for (const session of [
    { user: state.session.user, sessionId: 'session-2' },
    { user: { id: '26', email: 'other@example.test' }, sessionId: 'session-3' },
  ]) {
    check(0)
    browser.message = async () => ({ ok: true, state: { ...state, session } })
    browser.changed({}, 'session')
    await waitFor(() => !checkboxes()[0].checked)
    assert.equal(field('start-import').disabled, true)
    assert.equal(field('retry-items').hidden, true)
    await field('start-import').emit('click')
  }
  assert.ok(!sent.some(({ type }) => type === 'START_IMPORT'))
})

test('switching accounts during the last tab check cannot submit with the new credentials', async (context) => {
  const saved = {}
  let user = { id: '25', name: 'Original', email: 'original@example.test' }
  let posts = 0
  const service = createImportService({
    settings: { apiBaseUrl: 'https://api.example.test/', webBaseUrl: 'https://app.example.test/' },
    storage: { get: async () => saved, set: async data => { Object.assign(saved, data) } },
    fetch: async url => {
      if (url.endsWith('auth/login')) return Response.json({
        accessToken: 'test-access', refreshToken: 'test-refresh', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      })
      if (url.endsWith('users/me')) return Response.json({ user })
      posts += 1
      return Response.json({ importId: 'unexpected' }, { status: 202 })
    },
  })
  const login = () => service.handle({ type: 'LOGIN', email: user.email, password: 'fixture' })
  const first = await login()
  const { browser, check, field, sent } = await mountPopup(context, { service })
  const box = check(0)
  const finalRead = browser.reads + 2
  browser.query = async () => {
    if (browser.reads === finalRead) {
      user = { id: '26', name: 'Other', email: 'other@example.test' }
      await login()
    }
    return [tab]
  }
  await field('start-import').emit('click')
  assert.equal(sent.at(-1).expectedSessionId, first.state.session.sessionId)
  assert.equal(posts, 0)
  assert.equal(box.checked, false)
  assert.equal(field('account-email').textContent, user.email)
  assert.equal(field('start-import').disabled, true)
})

test('rechecks rows after the last tab lookup on the same document', async (context) => {
  const { browser, check, field, sent } = await mountPopup(context)
  check(0)
  const finalRead = browser.reads + 2
  browser.query = () => {
    if (browser.reads === finalRead) browser.candidates = [candidate(1, '002'), candidate(2)]
    return [tab]
  }
  await field('start-import').emit('click')
  assert.equal(field('start-import').disabled, true)
  assert.ok(!sent.some(({ type }) => type === 'START_IMPORT'))
})

test('a new selection clears the previous preview and binds refresh and open to the selected result', async (context) => {
  const { browser, check, field, sent } = await mountPopup(context)
  await field('retry').emit('click')
  assert.match(field('operation-status').textContent, /가져오기 B/)
  check(0)
  browser.message = async () => ({ ok: true, state: { ...state, operation: { ...state.operation, importId: 'C' } } })
  await field('start-import').emit('click')
  assert.equal(field('retry-items').hidden, true)
  assert.doesNotMatch(field('operation-status').textContent, /가져오기 B/)
  browser.changed({}, 'local')
  await waitFor(() => sent.at(-1).type === 'GET_STATE')
  assert.equal(sent.at(-1).importId, 'C')
  await field('open-result').emit('click')
  assert.deepEqual(sent.at(-1), { type: 'OPEN_RESULT', ...binding, importId: 'C' })
})

test('a vanished retry result invalidates the preview and prevents resending', async (context) => {
  const { browser, field, sent } = await mountPopup(context, { retryId: 'A' })
  const error = { code: 'RESULT_NOT_FOUND', message: 'Result unavailable' }
  browser.message = async () => ({ ok: false, error, state: { ...state, operation: { phase: 'stale', importId: 'A', error } } })
  await field('retry').emit('click')
  assert.equal(field('retry-items').hidden, true)
  assert.equal(field('retry').hidden, true)
  assert.equal(field('open-result').hidden, true)
  await field('retry').emit('click')
  assert.equal(sent.filter(({ type }) => type === 'RETRY_IMPORT').length, 1)
})

test('dedicated retry page only opens an accepted child and cannot retry another ID', async (context) => {
  const { browser, field, sent } = await mountPopup(context, { retryId: 'A' })
  browser.message = async () => ({ ok: true, state })
  await field('retry').emit('click')
  assert.equal(field('retry').hidden, true)
  assert.equal(field('open-result').hidden, false)
  await field('retry').emit('click')
  assert.ok(!sent.some(m => m.type.includes('RETRY') && m.importId !== 'A'))
  await field('open-result').emit('click')
  assert.deepEqual(sent.at(-1), { type: 'OPEN_RESULT', ...binding, importId: 'B' })
})

test('unverified notices are reviewable after completion, exhausted targets are not', async (context) => {
  const { browser, field } = await mountPopup(context)
  const operation = { ...state.operation, resultStatus: 'COMPLETED', hasUnverified: true }
  browser.message = async () => ({ ok: true, state: { ...state, operation } })
  browser.changed({}, 'local')
  await waitFor(() => field('operation-status').textContent.includes('미확인'))
  assert.equal(field('retry').hidden, false)
  browser.message = async () => ({ ok: true, state: { ...state, operation: { ...operation, retryExhausted: true } } })
  browser.changed({}, 'local')
  await waitFor(() => field('retry').hidden)
})

test('a changed results table in the same tab cannot submit the previous selection', async (context) => {
  const { browser, check, field, sent } = await mountPopup(context)
  check(0)
  browser.viewContext = 'different-table'
  await field('start-import').emit('click')
  assert.equal(field('start-import').disabled, true)
  assert.ok(!sent.some(message => message.type === 'START_IMPORT'))
})

test('rereading a non-G2B tab drops all selections without executing a script', async (context) => {
  const { browser, check, field, sent } = await mountPopup(context)
  check(0)
  browser.query = () => [{ ...tab, url: 'https://example.org/my-bids' }]
  let injections = 0
  globalThis.chrome.scripting.executeScript = async () => { injections += 1; return [] }
  await field('read-again').emit('click')
  assert.equal(injections, 0)
  assert.equal(field('open-g2b').hidden, false)
  assert.equal(field('start-import').disabled, true)
  assert.ok(!sent.some(message => message.type === 'START_IMPORT'))
})
