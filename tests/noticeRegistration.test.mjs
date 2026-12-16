import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../src/api/client.ts'
import { clearRegistration, createRegistration, parseNoticeNumber } from '../src/api/noticeRegistration.ts'

const number = 'R26BK01503660'
const item = { outcome: 'TRACKED', noticeNumber: number, trackedNoticeId: 'id', collectedRevision: '003' }
const completed = { status: 'COMPLETED', items: [item] }
const wait = () => new Promise(resolve => setImmediate(resolve))
const tick = async (t, ms) => {
  t.mock.timers.tick(ms)
  await wait()
}
function storage() {
  const records = new Map()
  return {
    records, getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value), removeItem: key => records.delete(key),
  }
}

function setup(t, { store = storage(), userId = 'one', historyId, responses = [completed], send } = {}) {
  const auth = new AbortController()
  const calls = { posts: [], reads: [], refreshes: 0 }
  const client = {
    async importNotices(candidates, key) {
      calls.posts.push({ candidates, key })
      if (send) return send(calls.posts.length)
      return { importId: 'job-' + calls.posts.length, status: 'QUEUED' }
    },
    async importResult(importId, signal) {
      calls.reads.push(importId)
      const response = responses.shift()
      if (response instanceof Error) throw response
      if (typeof response === 'function') return response(importId, signal)
      return { importId, ...response }
    },
  }
  const task = createRegistration({ client, signal: auth.signal, store, userId, historyId,
    onRefresh: () => calls.refreshes++ })
  const stop = task.start()
  t.after(stop)
  return { task, stop, store, auth, calls, view: task.getSnapshot,
    register: (raw = number) => { task.setInput(raw); task.submit() } }
}

test('정형 공고번호만 차수를 분리하고 공백, URL, 여러 번호, 범위 초과를 거부한다', () => {
  assert.deepEqual(parseNoticeNumber(' \tr26bk01503660-001\n'), { noticeNumber: number, officialRevision: '001' })
  assert.deepEqual(parseNoticeNumber(number), { noticeNumber: number })
  for (const raw of ['custom-2026-007', 'r26bk0001-001', 'R26BK01503660-12', 'a'.repeat(64)]) {
    assert.deepEqual(parseNoticeNumber(raw), { noticeNumber: raw.toUpperCase() })
  }
  for (const raw of ['', '  ', '---', 'ß', '가', 'A'.repeat(65), 'https://www.g2b.go.kr/', 'A\nB', 'A B', 'A,B', 'A\tB'])
    assert.equal(parseNoticeNumber(raw), null)
})

test('접수 전에 한 건을 저장하고 더블클릭과 Enter 중복을 차단한다', async t => {
  const { task, register, store, calls, view } = setup(t)
  register('A B')
  assert.equal(calls.posts.length, 0)
  register('  r26bk01503660-001 ')
  task.submit()
  register('OTHER')
  assert.equal(calls.posts.length, 1)
  const post = calls.posts[0]
  assert.deepEqual(post.candidates, [{ noticeNumber: number, officialRevision: '001' }])
  assert.deepEqual(JSON.parse([...store.records.values()][0]), { userId: 'one', candidate: post.candidates[0], key: post.key })
  await wait()
  assert.deepEqual(calls.reads, ['job-1'])
  assert.equal(calls.refreshes, 1)
  assert.equal(view().highlightId, 'id')
  assert.equal(store.records.size, 0)
})

test('접수 응답 유실 후 자동 POST 없이 이전 키와 본문으로만 복구하고 완료 응답도 GET으로 확인한다', async t => {
  const first = setup(t, { send: () => { throw new ApiError(0) } })
  first.register(number + '-001')
  await wait()
  assert.equal(first.view().action, '접수 다시 확인')
  first.stop()
  const next = setup(t, { store: first.store, send: () => ({ importId: '42', status: 'COMPLETED' }) })
  assert.equal(next.calls.posts.length, 0)
  next.register('OTHER')
  assert.equal(next.view().input, number + '-001')
  next.task.recover()
  next.task.recover()
  await wait()
  assert.deepEqual(next.calls.posts, first.calls.posts)
  assert.deepEqual(next.calls.reads, ['42'])
  assert.equal(next.view().result.items[0].trackedNoticeId, 'id')
})

test('GET 오류와 재시작 뒤에는 확인된 접수 ID만 조회한다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const first = setup(t, { responses: [new ApiError(503)] })
  first.register()
  await wait()
  assert.equal(first.view().action, '상태 다시 확인')
  first.stop()
  const next = setup(t, { store: first.store, responses: [new ApiError(404), completed] })
  await tick(t, 0)
  assert.match(next.view().message, /접수 내역/)
  next.task.recover()
  await wait()
  assert.deepEqual(next.calls, { reads: ['job-1', 'job-1'], posts: [], refreshes: 1 })
})

test('응답 이후 2·4·5초로 조회하고 대기 중에는 목록을 갱신하지 않는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const running = { status: 'RUNNING', items: null }
  const { register, calls, view } = setup(t, { responses: [{ status: 'QUEUED', items: null }, running, running, completed] })
  register()
  await wait()
  for (const [index, ms] of [2000, 4000, 5000].entries()) {
    await tick(t, ms - 1)
    assert.equal(calls.reads.length, index + 1)
    assert.equal(calls.refreshes, 0)
    assert.equal(view().pending, true)
    await tick(t, 1)
  }
  assert.equal(calls.reads.length, 4)
  assert.equal(calls.refreshes, 1)
  assert.equal(view().pending, false)
})

test('60초 후 자동 확인만 중단하고 늦게 도착한 응답은 무시한다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const deferred = Promise.withResolvers()
  let readSignal
  const { register, calls, view, task } = setup(t, { responses: [
    (_, signal) => { readSignal = signal; return deferred.promise }, completed,
  ] })
  register()
  await wait()
  await tick(t, 60000)
  assert.equal(readSignal.aborted, true)
  assert.equal(view().action, '상태 다시 확인')
  task.recover()
  await wait()
  deferred.resolve({ importId: 'job-1', ...completed })
  await wait()
  assert.equal(calls.posts.length, 1)
  assert.deepEqual(calls.reads, ['job-1', 'job-1'])
  assert.equal(calls.refreshes, 1)
  assert.equal(view().highlightId, 'id')
})

test('모순된 결과는 일시 정지하고 추적 ID 없는 마감·미확인은 목록을 변경하지 않는다', async t => {
  const responses = [
    { ...completed, importId: 'other' },
    { ...completed, items: [] },
    { ...completed, items: [{ ...item, noticeNumber: 'OTHER' }] },
    { ...completed, items: [{ ...item, trackedNoticeId: null }] },
    { ...completed, items: [{ ...item, outcome: 'SKIPPED_ENDED', trackedNoticeId: '' }] },
    { ...completed, items: [{ ...item, outcome: 'UNVERIFIED', trackedNoticeId: 'bad/id' }] },
    { ...completed, items: [{ ...item, outcome: 'UNKNOWN' }] },
    { ...completed, items: [{ ...item, outcome: 'FAILED' }] },
    { ...completed, items: [item, item] },
    { ...completed, status: 'PARTIAL_FAILED' },
    { ...completed, status: 'FAILED' },
    { ...completed, items: [{ ...item, collectedRevision: {} }] },
    { ...completed, items: [{ noticeNumber: number, outcome: 'SKIPPED_ENDED' }] },
    { ...completed, items: [{ noticeNumber: number, outcome: 'UNVERIFIED', reasonCode: 'NOTICE_NOT_FOUND' }] },
  ]
  const { task, register, calls, view } = setup(t, { responses })
  register()
  await wait()
  while (responses.length > 1) {
    assert.equal(view().result, undefined)
    assert.equal(view().action, '상태 다시 확인')
    assert.equal(calls.refreshes, 0)
    task.recover()
    await wait()
  }
  assert.equal(view().result.items[0].outcome, 'SKIPPED_ENDED')
  register()
  await wait()
  assert.equal(view().result.items[0].reasonCode, 'NOTICE_NOT_FOUND')
  assert.equal(calls.posts.length, 2)
  assert.equal(calls.refreshes, 0)
})

for (const [outcome, reasonCode] of [
  ['SKIPPED_ENDED', 'BID_ENDED'],
  ['UNVERIFIED', 'STATUS_UNVERIFIED'],
  ['UNVERIFIED', 'NOTICE_NOT_FOUND'],
]) {
  test(`추적 등록 후 ${reasonCode} 응답은 재접수 없이 조회를 끝내고 목록만 한 번 갱신한다`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const row = {
      noticeNumber: number, trackedNoticeId: '123', outcome, reasonCode,
      confirmedRevision: '003', collectedRevision: null, officialRevision: null,
    }
    const { register, view, calls, store, task } = setup(t, { responses: [
      { status: 'RUNNING', items: null },
      { status: 'COMPLETED', items: [row], failure: null },
    ] })
    register()
    await wait()
    assert.equal(view().pending, true)
    assert.equal(calls.refreshes, 0)
    await tick(t, 2000)
    assert.deepEqual(view().result?.items, [row])
    assert.equal(view().highlightId, '123')
    assert.equal(view().locked, false)
    assert.equal(view().pending, false)
    assert.equal(view().action, undefined)
    assert.equal(store.records.size, 0)
    task.recover()
    task.retryItem(row)
    await tick(t, 60000)
    assert.equal(calls.posts.length, 1)
    assert.deepEqual(calls.reads, ['job-1', 'job-1'])
    assert.equal(calls.refreshes, 1)
  })
}

test('원문 수집 실패는 추적 상태를 갱신하며 재수집은 정확히 그 건에 새 키를 사용한다', async t => {
  const failed = { ...item, outcome: 'FAILED', observedRevision: '001', collectedRevision: '002', confirmedRevision: '003' }
  const result = { status: 'FAILED', items: [failed], failure: { retryable: true } }
  const { task, register, calls, view } = setup(t, { responses: [result, completed] })
  register(number + '-001')
  await wait()
  assert.equal(calls.refreshes, 1)
  assert.equal(view().result.items[0].collectedRevision, '002')
  task.retryItem({ ...failed, noticeNumber: 'OTHER' })
  assert.equal(calls.posts.length, 1)
  task.retryItem(failed)
  task.retryItem(failed)
  await wait()
  assert.equal(calls.posts.length, 2)
  assert.notEqual(calls.posts[0].key, calls.posts[1].key)
  assert.deepEqual(calls.posts[0].candidates, calls.posts[1].candidates)
  assert.equal(calls.refreshes, 2)
})

test('로그인 만료로 중단된 후 사용자 전환과 명시적 로그아웃이 이전 상태를 제거한다', async t => {
  const deferred = Promise.withResolvers()
  const first = setup(t, { send: () => deferred.promise })
  first.register()
  first.auth.abort()
  assert.equal(first.store.records.size, 1)
  const next = setup(t, { store: first.store, userId: 'two' })
  assert.equal(next.view().input, '')
  assert.equal(next.store.records.size, 0)
  next.register()
  clearRegistration(next.store)
  next.auth.abort()
  deferred.resolve({ importId: 'late', status: 'QUEUED' })
  await wait()
  assert.equal(first.calls.reads.length + next.calls.reads.length, 0)
  assert.equal(next.store.records.size, 0)
})

test('이전 결과 링크는 새 등록과 별개로 여러 행을 조회하며 저장된 요청에 관여하지 않는다', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const main = setup(t, { responses: [new ApiError(503)] })
  main.register()
  await wait()
  const saved = [...main.store.records.values()][0]
  const old = setup(t, { store: main.store, historyId: 'history', responses: [{
    status: 'PARTIAL_FAILED', items: [item, { noticeNumber: 'ABC', outcome: 'FAILED' }], failure: { retryable: true },
  }] })
  await tick(t, 0)
  assert.equal(old.view().result.items.length, 2)
  old.register()
  old.task.retryItem(old.view().result.items[1])
  assert.deepEqual(old.calls, { reads: ['history'], posts: [], refreshes: 0 })
  assert.equal([...main.store.records.values()][0], saved)
})

test('확정적인 입력·설정 오류에 새 접수 확인을 요구하지 않고, 손상된 기록을 재전송하지 않는다', async t => {
  const store = storage()
  const errors = [new ApiError(400), new ApiError(409), new ApiError(503, 'G2B_NOT_CONFIGURED')]
  const { register, view, stop } = setup(t, { store, send: () => { throw errors.shift() } })
  for (const expected of [/번호/, /기존 요청/, /연동 설정/]) {
    register()
    await wait()
    assert.match(view().message, expected)
    assert.equal(view().locked, false)
    assert.equal(store.records.size, 0)
  }
  stop()
  store.getItem = () => '{'
  const next = setup(t, { store })
  assert.equal(next.view().input, '')
  assert.deepEqual(next.calls.posts, [])
})

test('진행 중인 등록과 다른 번호의 링크를 열어도 기존 접수와 결과를 보존한다', async t => {
  const { register, task, calls, view } = setup(t)
  register()
  task.prefill(number)
  assert.equal(view().suggestedNumber, undefined)
  task.prefill('R26BK01503661')
  assert.equal(view().input, number)
  assert.equal(view().locked, true)
  assert.equal(view().suggestedNumber, 'R26BK01503661')
  await wait()
  assert.equal(view().result.items[0].noticeNumber, number)
  assert.equal(view().suggestedNumber, 'R26BK01503661')
  task.setInput(view().suggestedNumber)
  assert.equal(view().input, 'R26BK01503661')
  assert.equal(view().suggestedNumber, undefined)
  assert.equal(view().result, undefined)
  assert.equal(calls.posts.length, 1)
  assert.deepEqual(calls.reads, ['job-1'])
})

test('임시 장애가 발생하면 접수 ID를 유지하고 복구 중 닫기 요청을 무시한다', async t => {
  const { register, task, calls, view, store } = setup(t, { responses: [new ApiError(503), completed] })
  register()
  await wait()
  task.endLookup()
  assert.equal(store.records.size, 1)
  assert.equal(view().locked, true)
  task.recover()
  await wait()
  assert.equal(view().result.items[0].noticeNumber, number)
  assert.equal(calls.posts.length, 1)
  assert.deepEqual(calls.reads, ['job-1', 'job-1'])
})

for (const [reason, response] of [
  ['서버에서 사라진 작업', new ApiError(404)],
  ['접수 ID가 다른 응답', { ...completed, importId: 'other' }],
  ['결과 항목이 없는 응답', { ...completed, items: [] }],
]) {
  test(reason + '은 직접 조회를 끝내고 나서만 다른 번호로 바꾼다', async t => {
    const { register, task, calls, store, view } = setup(t, { responses: [response] })
    register()
    await wait()
    assert.equal(view().canEndLookup, true)
    assert.equal(view().result, undefined)
    assert.equal(view().locked, true)
    assert.equal(store.records.size, 1)
    task.endLookup()
    assert.equal(store.records.size, 0)
    assert.equal(view().input, '')
    task.setInput('ABC')
    assert.equal(view().input, 'ABC')
    assert.equal(calls.posts.length, 1)
    assert.deepEqual(calls.reads, ['job-1'])
    assert.equal(calls.refreshes, 0)
  })
}
