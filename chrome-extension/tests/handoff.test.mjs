import assert from 'node:assert/strict'
import { test } from 'node:test'

test('popup messages hand selected notices through the worker to the React import route', async (context) => {
  const extensionOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/'
  const requests = []
  const tabs = []
  const handoffs = []
  const focused = []
  let webUserId = 'other-account'
  const storage = new Map()
  const durable = new Map()
  function storageArea(store) {
    return {
      get: async (key) => ({ [key]: structuredClone(store.get(key)) }),
      set: async (changes) => {
        for (const [key, value] of Object.entries(changes)) store.set(key, structuredClone(value))
      },
    }
  }
  let onMessage

  globalThis.chrome = {
    runtime: {
      id: new URL(extensionOrigin).hostname,
      getURL: (path) => new URL(path, extensionOrigin).href,
      onMessage: { addListener: (listener) => { onMessage = listener } },
    },
    storage: {
      session: storageArea(storage),
      local: {
        ...storageArea(durable),
        setAccessLevel: async (options) => assert.deepEqual(options, { accessLevel: 'TRUSTED_CONTEXTS' }),
      },
    },
    tabs: {
      create: async (options) => { tabs.push(options); return { id: 30 + tabs.length } },
      sendMessage: async (tabId, message, target) => {
        handoffs.push({ tabId, message, target })
        return { opened: message.userId === webUserId }
      },
      update: async (tabId, options) => focused.push({ tabId, options }),
    },
  }
  context.after(() => { delete globalThis.chrome })

  const user = { id: 'usr_01', name: 'Demo User', email: 'demo@example.org' }
  let jobCount = 0
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options })
    if (url.endsWith('/auth/login')) {
      return Response.json({ accessToken: 'sample-token', refreshToken: 'sample-refresh', expiresAt: new Date(Date.now() + 60_000).toISOString() })
    }
    if (url.endsWith('/users/me')) return Response.json({ user })
    const importId = 'imp_0' + ++jobCount
    return Response.json({ importId, status: 'QUEUED' }, {
      status: 202,
      headers: { Location: '/api/v1/tracked-notice-imports/' + importId },
    })
  })

  await import('../extension/background.mjs')

  assert.equal(onMessage({ type: 'GET_STATE' }, { id: chrome.runtime.id, url: 'https://www.g2b.go.kr/' }, () => {
    assert.fail('website senders cannot invoke popup commands')
  }), undefined)

  function send(message, sender = { id: chrome.runtime.id, url: chrome.runtime.getURL('popup.html') }) {
    return new Promise((resolve, reject) => {
      const asynchronous = onMessage(message, sender, resolve)
      if (asynchronous !== true) reject(new Error('worker did not accept a popup message'))
    })
  }

  const signedIn = await send({ type: 'LOGIN', email: user.email, password: 'example-only' })
  assert.equal(signedIn.ok, true)
  const binding = { expectedUserId: user.id, expectedSessionId: signedIn.state.session.sessionId }
  assert.deepEqual(signedIn.state.session.user, user)
  assert.equal('accessToken' in signedIn.state.session, false)
  assert.equal('refreshToken' in signedIn.state.session, false)
  assert.equal(requests[0].url, 'http://localhost:8080/api/v1/auth/login')
  assert.equal(requests[0].headers.has('X-BidPatch-Client'), false)
  assert.equal(requests[1].url, 'http://localhost:8080/api/v1/users/me')
  assert.equal(requests[1].headers.get('Authorization'), 'Bearer sample-token')

  const imported = await send({ type: 'START_IMPORT', ...binding, candidates: [
    { noticeNumber: 'R26BK01503660', officialRevision: '001', title: '화면에만 표시되는 공고명' },
  ] })
  assert.equal(imported.ok, true)
  assert.equal(imported.state.operation.phase, 'accepted')
  assert.equal(imported.state.operation.importId, 'imp_01')
  const post = requests[2]
  assert.equal(post.url, 'http://localhost:8080/api/v1/tracked-notice-imports')
  assert.equal(post.method, 'POST')
  assert.equal(post.credentials, 'omit')
  assert.equal(post.headers.get('Authorization'), 'Bearer sample-token')
  assert.ok(post.headers.get('Idempotency-Key'))
  assert.deepEqual(JSON.parse(post.body), { candidates: [{ noticeNumber: 'R26BK01503660', officialRevision: '001' }] })
  assert.deepEqual(tabs, [{ url: 'http://localhost:5173/#/notices?importId=imp_01' }])

  const website = {
    id: chrome.runtime.id, url: 'http://localhost:5173/#/notices',
    frameId: 0, documentId: 'web-document', tab: { id: 7, windowId: 2 },
  }
  assert.deepEqual(await send({ type: 'OPEN_NOTICE_IMPORT', requestId: 'click-1', mode: 'live' }, website), {
    status: 'opened',
  })
  await send({ type: 'START_IMPORT', ...binding, sourceTabId: 32, candidates: [{ noticeNumber: 'R26BK01503661' }] })
  assert.deepEqual(handoffs, [{
    tabId: 7, target: { documentId: 'web-document' },
    message: { type: 'BIDPATCH_IMPORT_RESULT', importId: 'imp_02', userId: user.id },
  }])
  assert.deepEqual(tabs.at(-1), { url: 'http://localhost:5173/#/notices?importId=imp_02' })
  assert.deepEqual(focused, [])

  webUserId = user.id
  await send({ type: 'START_IMPORT', ...binding, sourceTabId: 32, candidates: [{ noticeNumber: 'R26BK01503662' }] })
  assert.equal(tabs.length, 3)
  assert.deepEqual(handoffs.at(-1).message, {
    type: 'BIDPATCH_IMPORT_RESULT', importId: 'imp_03', userId: user.id,
  })
  assert.deepEqual(focused, [{ tabId: 7, options: { active: true } }])

  // The original web document can close after its ACK and before activation.
  chrome.tabs.update = async () => { throw new Error('tab closed') }
  const fallback = await send({ type: 'OPEN_RESULT', ...binding, importId: 'imp_03' })
  assert.ok(fallback.ok)
  assert.equal(tabs.length, 4)
  assert.deepEqual(tabs.at(-1), { url: 'http://localhost:5173/#/notices?importId=imp_03' })
  assert.equal(jobCount, 3)
})
