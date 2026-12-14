import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from '../scripts/build.mjs'

async function runBridge(t, { demo, rejectPopup = false }) {
  const root = await mkdtemp(join(tmpdir(), 'bidpatch-web-bridge-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const webUrl = 'http://localhost:5174/bidpatch/'
  const folder = await build({ demo, outputRoot: root, env: { BIDPATCH_EXTENSION_WEB_BASE: webUrl } })
  let onMessage
  let onWebMessage
  const attempts = []
  const replies = []
  const workerMessages = []
  const runtime = {
    id: 'chrome-extension-fixture',
    getURL: (path) => `chrome-extension://fixture/${path}`,
    onMessage: { addListener: (listen) => { onMessage = listen } },
  }
  globalThis.chrome = {
    runtime,
    storage: { session: {} },
    action: {
      openPopup: async (params) => {
        attempts.push(['popup', params])
        if (rejectPopup) throw new Error('Could not open popup')
      },
    },
    tabs: { create: async (options) => { attempts.push(['tab', options]) } },
  }
  t.after(() => { delete globalThis.chrome })
  await import(pathToFileURL(join(root, folder, 'background.mjs')).href)

  const sender = { id: runtime.id, url: `${webUrl}#/notices`, frameId: 0, tab: { id: 7, windowId: 3 } }
  function worker(message, actualSender = sender) {
    return new Promise((resolve) => {
      if (onMessage(message, actualSender, resolve) !== true) resolve(undefined)
    })
  }
  const origin = new URL(webUrl).origin
  const window = {
    location: { origin },
    addEventListener: (type, listen) => {
      assert.equal(type, 'message')
      onWebMessage = listen
    },
    postMessage: (message, target) => { replies.push([{ ...message }, target]) },
  }
  const content = await readFile(join(root, folder, 'web-bridge.js'), 'utf8')
  runInNewContext(content, {
    window,
    chrome: {
      runtime: {
        sendMessage: (message) => {
          workerMessages.push({ ...message })
          return worker(message)
        },
      },
    },
  })
  function click(mode, override = {}) {
    return onWebMessage({
      source: window,
      origin,
      data: { source: 'bidpatch-web', type: 'OPEN_NOTICE_IMPORT', requestId: 'req-1', mode, url: 'https://example.com/' },
      ...override,
    })
  }
  return { webUrl, origin, sender, worker, click, replies, attempts, workerMessages }
}

test('the web button opens the demo toolbar popup and receives the correlated result', async (t) => {
  const bridge = await runBridge(t, { demo: true })
  await bridge.click('live')
  assert.deepEqual(bridge.attempts, [])
  assert.deepEqual(bridge.replies, [])
  await bridge.click('demo')
  assert.deepEqual(bridge.workerMessages[1], { type: 'OPEN_NOTICE_IMPORT', mode: 'demo' })
  assert.deepEqual(bridge.attempts, [['popup', { windowId: 3 }]])
  assert.deepEqual(bridge.replies, [[{
    source: 'bidpatch-extension', type: 'OPEN_NOTICE_IMPORT_RESULT', requestId: 'req-1', status: 'opened',
  }, bridge.origin]])
})

test('the demo button still opens an extension tab if Chrome cannot show its toolbar popup', async (t) => {
  const bridge = await runBridge(t, { demo: true, rejectPopup: true })
  await bridge.click('demo')
  assert.deepEqual(bridge.attempts, [
    ['popup', { windowId: 3 }],
    ['tab', { windowId: 3, url: 'chrome-extension://fixture/popup.html' }],
  ])
  assert.equal(bridge.replies[0][0].status, 'opened')
})

test('a real web import opens only the configured G2B site and ignores disallowed launch requests', async (t) => {
  const bridge = await runBridge(t, { demo: false })
  await bridge.click('live', { source: {} })
  await bridge.click('live', { origin: 'https://example.com' })
  assert.deepEqual(bridge.workerMessages, [])
  const launch = { type: 'OPEN_NOTICE_IMPORT', mode: 'live' }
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
  await bridge.click('live')
  assert.deepEqual(bridge.attempts, [['tab', { windowId: 3, url: 'https://www.g2b.go.kr/' }]])
  assert.equal(bridge.replies[0][0].status, 'opened')
})
