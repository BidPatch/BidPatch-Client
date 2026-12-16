import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from '../scripts/build.mjs'

async function runBridge(t, { demo, rejectPopup = false, loseTabRecord = false, onCreate } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'bidpatch-web-bridge-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const webUrl = 'http://localhost:5174/bidpatch/'
  const folder = await build({ demo, outputRoot: root, env: { BIDPATCH_EXTENSION_WEB_BASE: webUrl } })
  let onMessage
  const webListeners = new Set()
  let onResultMessage
  const attempts = []
  const replies = []
  const workerMessages = []
  const state = new Map()
  const durable = new Map()
  const runtime = {
    id: 'chrome-extension-fixture',
    getURL: (path) => `chrome-extension://fixture/${path}`,
    onMessage: { addListener: (listen) => { onMessage = listen } },
  }
  globalThis.chrome = {
    runtime,
    storage: {
      local: {
        async setAccessLevel() {},
        async get(key) { return { [key]: structuredClone(durable.get(key)) } },
        async set(values) {
          for (const [key, value] of Object.entries(values)) durable.set(key, structuredClone(value))
        },
      },
      session: {
        async get(key) { return { [key]: structuredClone(state.get(key)) } },
        async set(values) {
          if (loseTabRecord && values['bidpatch.launches']?.some((launch) => launch.status === 'opened')) {
            throw new Error('worker lost final state write')
          }
          for (const [key, value] of Object.entries(values)) state.set(key, structuredClone(value))
        },
      },
    },
    action: {
      openPopup: async (params) => {
        attempts.push(['popup', params])
        if (rejectPopup) throw new Error('Could not open popup')
      },
    },
    tabs: {
      create: async (options) => {
        attempts.push(['tab', options])
        if (onCreate) await onCreate()
        return { id: 8 }
      },
      sendMessage: async (...args) => { attempts.push(['handoff', ...args]); return { opened: true } },
      update: async (...args) => { attempts.push(['focus', ...args]) },
    },
  }
  t.after(() => { delete globalThis.chrome })
  async function restart() {
    await import(pathToFileURL(join(root, folder, 'background.mjs')).href + '?instance=' + crypto.randomUUID())
  }
  await restart()

  const sender = { id: runtime.id, url: `${webUrl}#/notices`, frameId: 0, documentId: 'doc-1', tab: { id: 7, windowId: 3 } }
  function worker(message, actualSender = sender) {
    return new Promise((resolve) => {
      if (onMessage(message, actualSender, resolve) !== true) resolve(undefined)
    })
  }
  const origin = new URL(webUrl).origin
  const window = {
    location: new URL(webUrl),
    crypto: globalThis.crypto,
    setTimeout, clearTimeout,
    addEventListener: (type, listen) => {
      assert.equal(type, 'message')
      webListeners.add(listen)
    },
    removeEventListener: (_, listen) => webListeners.delete(listen),
    postMessage: (message, target) => { replies.push([{ ...message }, target]) },
  }
  const content = await readFile(join(root, folder, 'web-bridge.js'), 'utf8')
  runInNewContext(content, {
    window, URL,
    chrome: {
      runtime: {
        id: runtime.id,
        onMessage: { addListener: (listener) => { onResultMessage = listener } },
        sendMessage: (message) => {
          workerMessages.push({ ...message })
          return worker(message)
        },
      },
    },
  })
  function dispatch(data, event = {}) {
    return Promise.all([...webListeners].map((listener) => listener({ source: window, origin, data, ...event })))
  }
  function click(mode, { event = {}, ...payload } = {}) {
    return dispatch({
      source: 'bidpatch-web', type: 'OPEN_NOTICE_IMPORT', requestId: 'req-1', mode, ...payload,
    }, event)
  }
  return { webUrl, origin, sender, worker, click, replies, attempts, workerMessages, restart, onResultMessage, dispatch, window, state }
}

test('the web button acknowledges only the installed demo mode and sends a correlated result', async (t) => {
  const bridge = await runBridge(t, { demo: true })
  await bridge.click('live')
  assert.deepEqual(bridge.attempts, [])
  assert.deepEqual(bridge.replies, [])
  await bridge.click('demo')
  assert.deepEqual(bridge.workerMessages[0], {
    type: 'OPEN_NOTICE_IMPORT', requestId: 'req-1', mode: 'demo', importId: undefined, statusOnly: undefined,
  })
  assert.deepEqual(bridge.attempts, [['popup', { windowId: 3 }]])
  assert.deepEqual(bridge.replies, [[{
    source: 'bidpatch-extension', type: 'OPEN_NOTICE_IMPORT_ACK', requestId: 'req-1', mode: 'demo',
  }, bridge.origin], [{
    source: 'bidpatch-extension', type: 'OPEN_NOTICE_IMPORT_RESULT', requestId: 'req-1', mode: 'demo', status: 'opened',
  }, bridge.origin]])
})

test('the demo fallback opens one extension tab even after a repeated status lookup', async (t) => {
  const bridge = await runBridge(t, { demo: true, rejectPopup: true })
  await bridge.click('demo')
  await bridge.click('demo', { statusOnly: true })
  assert.deepEqual(bridge.attempts, [
    ['popup', { windowId: 3 }],
    ['tab', { windowId: 3, url: 'chrome-extension://fixture/popup.html' }],
  ])
  assert.equal(bridge.replies.at(-1)[0].status, 'opened')
})

test('a real web import opens only the configured site and ignores disallowed launch requests', async (t) => {
  const bridge = await runBridge(t, { demo: false })
  await bridge.click('live', { event: { source: {} } })
  await bridge.click('live', { event: { origin: 'https://example.com' } })
  assert.deepEqual(bridge.workerMessages, [])
  const launch = { type: 'OPEN_NOTICE_IMPORT', requestId: 'req-1', mode: 'live' }
  for (const sender of [
    { ...bridge.sender, id: 'another-extension' },
    { ...bridge.sender, frameId: 2 },
    { ...bridge.sender, url: 'http://localhost:5175/bidpatch/' },
    { ...bridge.sender, url: `${bridge.origin}/other-path/` },
  ]) {
    assert.equal(await bridge.worker(launch, sender), undefined)
  }
  assert.equal(await bridge.worker({ type: 'LOGIN' }), undefined)
  assert.equal(await bridge.worker({ type: 'START_IMPORT' }), undefined)
  assert.deepEqual(bridge.attempts, [])
  await bridge.click('live', { url: 'https://example.com/' })
  assert.deepEqual(bridge.attempts, [['tab', { windowId: 3, url: 'https://www.g2b.go.kr/' }]])
  assert.equal(bridge.replies.at(-1)[0].status, 'opened')
})

test('a delayed tab open and a concurrent status check share one Chrome action', async (t) => {
  const { promise: creating, resolve: reached } = Promise.withResolvers()
  const { promise: blocked, resolve: release } = Promise.withResolvers()
  const bridge = await runBridge(t, { demo: false, onCreate: () => { reached(); return blocked } })
  const first = bridge.click('live')
  await creating
  assert.equal(bridge.replies[0][0].type, 'OPEN_NOTICE_IMPORT_ACK')
  const second = bridge.click('live', { statusOnly: true })
  release()
  await Promise.all([first, second])
  await bridge.restart()
  await bridge.click('live', { statusOnly: true })
  assert.equal(bridge.attempts.length, 1)
  assert.equal(bridge.replies.at(-1)[0].status, 'opened')
})

test('losing the final tab-open write does not replay the side effect on restart', async (t) => {
  const bridge = await runBridge(t, { demo: false, loseTabRecord: true })
  await bridge.click('live')
  assert.equal(bridge.replies.at(-1)[0].status, 'delayed')
  await bridge.restart()
  await bridge.click('live', { statusOnly: true })
  assert.equal(bridge.replies.at(-1)[0].status, 'delayed')
  assert.equal(bridge.attempts.length, 1)
  bridge.state.get('bidpatch.launches')[0].createdAt -= 60_000
  await bridge.click('live', { statusOnly: true })
  assert.equal(bridge.replies.at(-1)[0].status, 'failed')
  assert.equal(bridge.attempts.length, 1)
})

test('a lost initial request is reported as failed without opening a tab on status checks', async (t) => {
  const bridge = await runBridge(t)
  await bridge.click('live', { statusOnly: true })
  assert.equal(bridge.replies.at(-1)[0].status, 'failed')
  assert.equal(bridge.attempts.length, 0)
  await bridge.click('live', { requestId: 'req-2' })
  assert.equal(bridge.replies.at(-1)[0].status, 'opened')
  assert.equal(bridge.attempts.length, 1)
})

test('an unavailable launch ledger cannot cause an endless delayed status check', async (t) => {
  const bridge = await runBridge(t)
  chrome.storage.session.get = async () => { throw new Error('unavailable') }
  await bridge.click('live')
  assert.equal(bridge.replies.at(-1)[0].status, 'delayed')
  await bridge.click('live', { statusOnly: true })
  assert.equal(bridge.replies.at(-1)[0].status, 'failed')
  assert.equal(bridge.attempts.length, 0)
})

test('rapid relaunch on the same page reuses the opened tab, with status for both request IDs', async (t) => {
  const bridge = await runBridge(t)
  await bridge.click('live')
  await bridge.click('live', { requestId: 'req-2' })
  await bridge.click('live', { requestId: 'req-2', statusOnly: true })
  assert.equal(bridge.replies.at(-1)[0].status, 'opened')
  assert.equal(bridge.attempts.filter(([type]) => type === 'tab').length, 1)
  await bridge.click('live', { requestId: 'req-3', importId: 'new-import' })
  assert.equal(bridge.attempts.filter(([type]) => type === 'tab').length, 2)
})

test('a web retry opens the extension with the exact result ID and never submits it', async (t) => {
  const bridge = await runBridge(t, { demo: false })
  await bridge.click('live', { importId: 'old-A' })
  assert.deepEqual(bridge.attempts, [
    ['tab', { windowId: 3, url: 'chrome-extension://fixture/popup.html?retryImportId=old-A' }],
  ])
  assert.equal(bridge.workerMessages[0].importId, 'old-A')

  await bridge.click('live', { importId: 'unrelated-B', statusOnly: true })
  assert.equal(bridge.replies.at(-1)[0].status, 'failed')
  assert.equal(bridge.attempts.length, 1)
  const sender = { id: bridge.sender.id, url: bridge.attempts[0][1].url, tab: { id: 8 } }
  assert.deepEqual(await bridge.worker({ type: 'RETRY_IMPORT', importId: 'unrelated-B' }, sender), { ok: false })
})

test('a demo toolbar popup can return its result to the specific launching web document', async (t) => {
  const user = { id: 'verified-demo-account', name: 'Demo', email: 'demo@example.test' }
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/auth/login')) {
      return Response.json({
        accessToken: 'demo-access', refreshToken: 'demo-refresh', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      })
    }
    if (url.endsWith('/users/me')) return Response.json({ user })
    return Response.json({ importId: 'demo-result-A', status: 'QUEUED' }, { status: 202 })
  })

  const bridge = await runBridge(t, { demo: true })
  await bridge.click('demo')
  const popup = { id: bridge.sender.id, url: 'chrome-extension://fixture/popup.html' }
  const login = await bridge.worker({ type: 'LOGIN', email: user.email, password: 'demo' }, popup)
  assert.ok(login.ok)
  assert.ok((await bridge.worker({
    type: 'START_IMPORT', expectedUserId: user.id, expectedSessionId: login.state.session.sessionId,
    sourceTabId: 7, candidates: [{ noticeNumber: 'R26BK01503660' }],
  }, popup)).ok)
  assert.deepEqual(bridge.attempts, [
    ['popup', { windowId: 3 }],
    ['handoff', 7, { type: 'BIDPATCH_IMPORT_RESULT', importId: 'demo-result-A', userId: user.id }, { documentId: 'doc-1' }],
    ['focus', 7, { active: true }],
  ])
})

test('the content script binds a result response to the originating page and extension', async (t) => {
  const bridge = await runBridge(t, { demo: true })
  const message = { type: 'BIDPATCH_IMPORT_RESULT', importId: 'imp_1', userId: 'user_1' }
  assert.equal(bridge.onResultMessage(message, { id: 'another-extension' }, () => assert.fail()), undefined)

  const { promise: result, resolve } = Promise.withResolvers()
  assert.equal(bridge.onResultMessage(message, { id: bridge.sender.id }, resolve), true)
  const [{ requestId }] = bridge.replies.at(-1)
  const ack = { source: 'bidpatch-web', type: 'BIDPATCH_IMPORT_RESULT_ACK', requestId, opened: true }
  await bridge.dispatch(ack, { origin: 'https://unrelated.test' })
  await bridge.dispatch({ ...ack, requestId: 'another-request' })
  await bridge.dispatch(ack)
  assert.equal((await result).opened, true)
})

test('an ACK after 610ms still returns a single successful handoff', async (t) => {
  const bridge = await runBridge(t)
  const message = { type: 'BIDPATCH_IMPORT_RESULT', importId: 'delayed', userId: 'owner' }
  const { promise, resolve } = Promise.withResolvers()
  bridge.onResultMessage(message, { id: bridge.sender.id }, resolve)
  const [{ requestId }] = bridge.replies.at(-1)
  await new Promise(done => setTimeout(done, 610))
  await bridge.dispatch({ source: 'bidpatch-web', type: 'BIDPATCH_IMPORT_RESULT_ACK', requestId, opened: true })
  assert.equal((await promise).opened, true)
})

test('lost ACK accepts a new matching route, never a stale route or a different import', async (t) => {
  const bridge = await runBridge(t)
  const message = { type: 'BIDPATCH_IMPORT_RESULT', importId: 'result-a', userId: 'owner' }
  const location = bridge.window.location
  let timeout
  bridge.window.setTimeout = (callback) => { timeout = callback }
  for (const [start, end, opened] of [
    ['#/notices', '#/notices?importId=result-a', true],
    ['#/notices', '#/notices?importId=result-b', false],
    ['#/notices?importId=result-a', '#/notices?importId=result-a', false],
  ]) {
    const { promise, resolve } = Promise.withResolvers()
    location.hash = start
    bridge.onResultMessage(message, { id: bridge.sender.id }, resolve)
    location.hash = end
    timeout()
    assert.equal((await promise).opened, opened)
  }
})
