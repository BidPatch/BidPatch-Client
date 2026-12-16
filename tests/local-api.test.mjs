import assert from 'node:assert/strict'
import test from 'node:test'
import { createLocalApi } from '../scripts/local-api.mjs'
import { createClient } from '../src/api/client.ts'
import { loadNotice } from '../src/api/notices.ts'
import { createRegistration } from '../src/api/noticeRegistration.ts'

const origin = 'http://localhost:5173'
const base = '/api/v1'
const email = 'demo@bidpatch.example'
const password = 'BidPatchDemo123!'
const number = 'R99BK00000001'

// Exercise the actual web client, including its credentials mode, without opening a port.
async function example(t, override) {
  const queue = []
  const handle = createLocalApi({ schedule: (finish) => queue.push(finish) })
  let cookie
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const headers = new Headers(init.headers)
    headers.set('Origin', origin)
    if (cookie && init.credentials === 'include') headers.set('Cookie', cookie)
    const response = await handle(new Request(origin + path, { ...init, headers }))
    const setCookie = response.headers.get('Set-Cookie')
    if (setCookie && init.credentials === 'include') {
      assert.match(setCookie, /HttpOnly; SameSite=Strict/)
      cookie = setCookie.includes('Max-Age=0') ? undefined : setCookie.split(';')[0]
    }
    return override?.(new URL(path, origin), response) ?? response
  })
  const auth = createClient(base)
  const session = await auth.login(email, password)
  assert.equal(session.user.email, email)
  return {
    auth, session, handle, client: createClient(base, session.accessToken),
    readCookie: () => cookie,
    finish: () => {
      assert.equal(queue.length, 1)
      queue.shift()()
    },
  }
}

test('로컬 웹 로그인, 쿠키 재발급, 로그아웃 후 세션 폐기', async (t) => {
  const { auth, session, client, readCookie, handle } = await example(t)
  await assert.rejects(auth.login(email, 'incorrect'), { status: 401 })
  await assert.rejects(auth.me(), { status: 401, code: 'AUTH_REQUIRED' })
  const first = readCookie()
  const restored = await auth.restoreSession()
  assert.notEqual(first, readCookie())
  assert.deepEqual(restored.user, session.user)
  assert.notEqual(restored.accessToken, session.accessToken)
  const refresh = (headers) => handle(new Request(origin + base + '/auth/refresh', { method: 'POST', headers }))
  assert.equal((await refresh({ Cookie: first, 'X-BidPatch-Client': 'web' })).status, 401)
  assert.equal((await refresh({ Cookie: readCookie() })).status, 400)
  assert.equal((await refresh({ Origin: 'https://example.com' })).status, 403)
  await assert.rejects(client.me(), { status: 401 })
  const current = createClient(base, restored.accessToken)
  await current.logout()
  assert.equal(readCookie(), undefined)
  await assert.rejects(current.me(), { status: 401 })
  await assert.rejects(auth.restoreSession(), { status: 401 })
})

test('번호만 접수한 작업을 같은 키로 복구하고 목록·상세에서 최신 차수를 확인', async (t) => {
  const { client, finish } = await example(t)
  const input = [{ noticeNumber: number }]
  const first = await client.importNotices(input, 'abc')
  assert.equal(first.status, 'QUEUED')
  assert.equal((await client.importResult(first.importId)).items, null)
  assert.deepEqual(await client.importNotices([{ noticeNumber: number.toLowerCase() }], 'abc'), first)
  await assert.rejects(client.importNotices([{ noticeNumber: number, officialRevision: '001' }], 'abc'), {
    status: 409, code: 'IDEMPOTENCY_KEY_CONFLICT',
  })
  finish()
  assert.deepEqual(await client.importNotices(input, 'abc'), { ...first, status: 'COMPLETED' })
  const { items: [item] } = await client.importResult(first.importId)
  assert.equal(item.outcome, 'TRACKED')
  assert.equal(item.observedRevision, null)
  assert.equal(item.confirmedRevision, '001')
  assert.equal(item.collectedRevision, '001')
  const rows = await client.notices()
  assert.equal(rows.length, 1)
  const detail = await loadNotice(client, item.trackedNoticeId, new Set())
  assert.equal(detail.number, number)
  assert.equal(detail.revision, item.collectedRevision)
  assert.equal(rows[0].latestVersion.officialRevision, detail.revision)
})

test('번호 등록 후 일부 API가 404여도 저장된 최신 차수의 체크리스트와 근거를 보여준다', async t => {
  const missing = new Set(['review-results', 'changes', 'submission-statuses'])
  const requests = new Set()
  const { client, finish } = await example(t, (url) => {
    const resource = url.pathname.split('/').at(-1)
    if (missing.has(resource)) {
      requests.add(resource)
      return Response.json({ code: 'RESOURCE_NOT_FOUND' }, { status: 404 })
    }
    if (resource !== 'checklist') return
    const noticeVersionId = url.searchParams.get('noticeVersionId')
    return Response.json({
      noticeVersionId, status: 'READY',
      checklist: { id: 'check-3', noticeVersionId, items: [{
        id: 'item-3', title: '실적 요건', submissionMethod: '전자우편',
        evidence: [{ noticeVersionId, location: '3쪽', excerpt: '실적 2건 이상' }],
      }] },
    })
  })
  const { importId } = await client.importNotices([{ noticeNumber: 'R99BK00000002', officialRevision: '001' }], 'key')
  finish()
  const { items: [result] } = await client.importResult(importId)
  const [row] = await client.notices()
  assert.equal(result.trackedNoticeId, row.trackedNoticeId)
  const detail = await loadNotice(client, result.trackedNoticeId, new Set())
  assert.deepEqual(requests, missing)
  assert.equal(detail.revision, '003')
  assert.equal(detail.checklistStatus, 'READY')
  assert.equal(detail.items[0].title, '실적 요건')
  assert.equal(detail.items[0].noticeEvidence.noticeVersionId, row.latestVersion.id)
  assert.equal(detail.items[0].requirement.submissionMethod, '전자우편')
  assert.equal(detail.items[0].unreviewed, true)
})

test('이전 차수를 입력해도 최신 차수 등록, 추적 중복 방지, 해제 후 재등록', async (t) => {
  const { client, finish } = await example(t)
  const input = [{ noticeNumber: 'R99BK00000002', officialRevision: '001' }]
  async function register(key) {
    const { importId } = await client.importNotices(input, key)
    finish()
    return (await client.importResult(importId)).items[0]
  }
  const row = await register('first')
  assert.equal(row.observedRevision, '001')
  assert.equal(row.confirmedRevision, '003')
  assert.equal(row.collectedRevision, '003')
  const duplicate = await register('second')
  assert.equal(duplicate.outcome, 'ALREADY_TRACKED')
  assert.equal(duplicate.trackedNoticeId, row.trackedNoticeId)
  assert.equal((await client.notices()).length, 1)
  await client.untrack(row.trackedNoticeId)
  assert.deepEqual(await client.notices(), [])
  assert.equal((await register('third')).outcome, 'TRACKED')
})

test('추적 ID 발급 전 마감·미확인·예제 외 번호는 등록하지 않고 일시 오류는 새 키로 재시도', async (t) => {
  const { client, finish } = await example(t)
  for (const [noticeNumber, outcome, reasonCode] of [
    ['R99BK00000003', 'SKIPPED_ENDED', 'BID_ENDED'],
    ['R99BK00000005', 'UNVERIFIED', 'STATUS_UNVERIFIED'],
    ['R26BK01503660', 'UNVERIFIED', 'NOTICE_NOT_FOUND'],
    ['R99BK00000004', 'FAILED', 'UPSTREAM_UNAVAILABLE'],
    [number, 'FAILED', 'STALE_REVISION'],
  ]) {
    const input = [{ noticeNumber, officialRevision: '002' }]
    const { importId } = await client.importNotices(input, noticeNumber)
    finish()
    const result = await client.importResult(importId)
    assert.equal(result.items[0].outcome, outcome)
    assert.equal(result.items[0].reasonCode, reasonCode)
    assert.equal(result.items[0].trackedNoticeId, null)
    if (outcome === 'FAILED') {
      assert.equal(result.status, 'FAILED')
      assert.equal(result.failure.retryable, true)
      assert.equal((await client.importNotices(input, noticeNumber)).importId, importId)
      assert.notEqual((await client.importNotices(input, noticeNumber + '-retry')).importId, importId)
      finish()
    } else {
      assert.equal(result.status, 'COMPLETED')
      assert.equal(result.failure, null)
    }
  }
  assert.deepEqual(await client.notices(), [])
  await assert.rejects(client.importResult('missing'), { status: 404 })
})

test('공고 한 건, 차수 형식, 요청 키 검증 및 인증되지 않은 등록 차단', async (t) => {
  const { auth, client } = await example(t)
  const row = { noticeNumber: number }
  await assert.rejects(auth.importNotices([row], 'key'), { status: 401 })
  for (const input of [[], [row, row], [{ noticeNumber: 'a b' }], [{ ...row, officialRevision: '0001' }]]) {
    await assert.rejects(client.importNotices(input, 'key'), { status: 400 })
  }
  for (const key of ['', 'a b', 'a'.repeat(256)]) {
    await assert.rejects(client.importNotices([row], key), { status: 400 })
  }
})

test('시연 계정에서 등록 → 화면 재진입 → GET 복구 → 최신 차수 목록·상세까지 연결한다', async t => {
  const { auth, session, client, finish } = await example(t)
  const values = new Map()
  const store = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  let reloads = 0
  const options = { store, userId: session.user.id, signal: new AbortController().signal, onRefresh: () => reloads++ }
  const task = createRegistration({ ...options, client })
  const stop = task.start()
  t.after(stop)
  task.setInput('  r99bk00000002-001 ')
  task.submit()
  task.submit()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(task.getSnapshot().pending, true)
  const saved = JSON.parse([...values.values()][0])
  assert.ok(saved.importId)
  assert.equal(saved.candidate.officialRevision, '001')
  assert.equal(reloads, 0)
  stop()
  finish()

  const restored = await auth.restoreSession()
  const next = createClient(base, restored.accessToken)
  const post = t.mock.method(next, 'importNotices')
  const get = t.mock.method(next, 'importResult')
  const resumed = createRegistration({ ...options, client: next })
  const ready = Promise.withResolvers()
  const unsubscribe = resumed.subscribe(() => {
    const state = resumed.getSnapshot()
    if (!state.pending && state.result) ready.resolve(state)
    if (state.action) ready.reject(new Error(state.message))
  })
  t.after(unsubscribe)
  const disconnect = resumed.start()
  t.after(disconnect)
  const state = await ready.promise
  assert.equal(post.mock.calls.length, 0)
  assert.equal(get.mock.calls.length, 1)
  assert.equal(get.mock.calls[0].arguments[0], saved.importId)
  assert.equal(reloads, 1)
  assert.equal(values.size, 0)
  const [row] = await next.notices()
  const detail = await loadNotice(next, row.trackedNoticeId, new Set())
  assert.equal(state.highlightId, row.trackedNoticeId)
  assert.equal(state.result.items[0].observedRevision, '001')
  assert.equal(state.result.items[0].confirmedRevision, '003')
  assert.equal(row.latestVersion.officialRevision, '003')
  assert.equal(detail.revision, '003')
  assert.equal(detail.title, '[시연] 통합 웹서비스 구축')
})
