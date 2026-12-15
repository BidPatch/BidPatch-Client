import assert from 'node:assert/strict'
import { test } from 'node:test'

test('popup messages hand selected notices through the worker to the React import route', async (context) => {
  const extensionOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/'
  const requests = []
  const tabs = []
  const storage = new Map()
  let onMessage

  globalThis.chrome = {
    runtime: {
      id: new URL(extensionOrigin).hostname,
      getURL: (path) => new URL(path, extensionOrigin).href,
      onMessage: { addListener: (listener) => { onMessage = listener } },
    },
    storage: {
      session: {
        get: async (key) => ({ [key]: structuredClone(storage.get(key)) }),
        set: async (changes) => {
          for (const [key, value] of Object.entries(changes)) storage.set(key, structuredClone(value))
        },
      },
    },
    tabs: { create: async (options) => tabs.push(options) },
  }
  context.after(() => { delete globalThis.chrome })

  const user = { id: 'usr_01', name: 'Demo User', email: 'demo@example.org' }
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options })
    if (url.endsWith('/auth/login')) {
      return Response.json({ accessToken: 'sample-token', refreshToken: 'sample-refresh', expiresAt: new Date(Date.now() + 60_000).toISOString() })
    }
    if (url.endsWith('/users/me')) return Response.json({ user })
    return Response.json({ importId: 'imp_01', status: 'QUEUED' }, {
      status: 202,
      headers: { Location: '/api/v1/tracked-notice-imports/imp_01' },
    })
  })

  await import('../extension/background.mjs')

  assert.equal(onMessage({ type: 'GET_STATE' }, { id: chrome.runtime.id, url: 'https://www.g2b.go.kr/' }, () => {
    assert.fail('website senders cannot invoke popup commands')
  }), undefined)

  function send(message) {
    return new Promise((resolve, reject) => {
      const asynchronous = onMessage(message, { id: chrome.runtime.id, url: chrome.runtime.getURL('popup.html') }, resolve)
      if (asynchronous !== true) reject(new Error('worker did not accept a popup message'))
    })
  }

  const signedIn = await send({ type: 'LOGIN', email: user.email, password: 'example-only' })
  assert.equal(signedIn.ok, true)
  assert.deepEqual(signedIn.state.session.user, user)
  assert.equal('accessToken' in signedIn.state.session, false)
  assert.equal('refreshToken' in signedIn.state.session, false)
  assert.equal(requests[0].url, 'http://localhost:8080/api/v1/auth/login')
  assert.equal(requests[0].headers.has('X-BidPatch-Client'), false)
  assert.equal(requests[1].url, 'http://localhost:8080/api/v1/users/me')
  assert.equal(requests[1].headers.get('Authorization'), 'Bearer sample-token')

  const imported = await send({ type: 'START_IMPORT', candidates: [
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
})
