import assert from 'node:assert/strict'
import test from 'node:test'
import { requestNoticeImport } from '../src/lists/noticeImportBridge.ts'

function fakeWindow(t) {
  const browser = new EventTarget()
  const messages = []
  const callbacks = new Map()
  let timerId = 0
  Object.assign(browser, {
    location: { origin: 'http://localhost:5173' },
    crypto: globalThis.crypto,
    postMessage: (data, origin) => messages.push({ data, origin }),
    setTimeout: (callback) => {
      timerId += 1
      callbacks.set(timerId, callback)
      return timerId
    },
    clearTimeout: (timer) => callbacks.delete(timer),
  })
  const previous = globalThis.window
  globalThis.window = browser
  t.after(() => {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  })
  return { browser, messages, callbacks }
}

test('opens the requested extension mode only after a matching response from this page', async (t) => {
  const { browser, messages, callbacks } = fakeWindow(t)
  const pending = requestNoticeImport('demo', new AbortController().signal)
  const [{ data, origin }] = messages
  assert.deepEqual(data, {
    source: 'bidpatch-web', type: 'OPEN_NOTICE_IMPORT', requestId: data.requestId, mode: 'demo',
  })
  assert.equal(origin, browser.location.origin)

  const reply = { source: 'bidpatch-extension', type: 'OPEN_NOTICE_IMPORT_RESULT', requestId: data.requestId, status: 'opened' }
  const dispatch = (fields) => browser.dispatchEvent(Object.assign(new Event('message'), {
    source: browser, origin, data: reply, ...fields,
  }))
  dispatch({ origin: 'https://example.org' })
  dispatch({ source: new EventTarget() })
  dispatch({ data: { ...reply, requestId: 'other-request' } })
  assert.equal(callbacks.size, 1)

  dispatch({})
  assert.equal(await pending, 'opened')
  assert.equal(callbacks.size, 0)
})

test('falls back when the extension does not respond and cleans up a cancelled launch', async (t) => {
  const { messages, callbacks } = fakeWindow(t)
  const timeout = requestNoticeImport('live', new AbortController().signal)
  assert.equal(messages[0].data.mode, 'live')
  callbacks.values().next().value()
  assert.equal(await timeout, 'unavailable')
  assert.equal(callbacks.size, 0)

  const controller = new AbortController()
  const cancelled = requestNoticeImport('demo', controller.signal)
  controller.abort()
  assert.equal(await cancelled, 'unavailable')
  assert.equal(callbacks.size, 0)
})
