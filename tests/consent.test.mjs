import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '../src/api/client.ts'
import { emailActions, reviewEmail } from '../src/api/notificationEmail.ts'
import { saveSubmission } from '../src/api/notices.ts'
import { reminderEmail as item, preview, pending } from './emailFixture.mjs'

const client = createClient('/api/v1', 'fixture')
const path = '/api/v1/notifications/notification-1/email'

function mock(t, ...responses) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method || 'GET', init.body && JSON.parse(init.body)])
    assert.equal(init.headers.get('Authorization'), 'Bearer fixture')
    const value = responses.shift()
    if (value instanceof Error) throw value
    return typeof value === 'number' ? Response.json({}, { status: value }) : Response.json(value)
  })
  return calls
}

test('보완 메일은 열람과 결정 요청을 분리하고 승인한 revision으로만 취소한다', async (t) => {
  const cancelled = { ...preview, status: 'CANCELLED', revision: 2, allowedActions: [] }
  const calls = mock(t, preview, pending, cancelled)
  const first = await reviewEmail(client, item)
  assert.deepEqual(calls, [[path, 'GET', undefined]])
  const accepted = await reviewEmail(client, item, { action: 'APPROVE', preview: first.email })
  assert.deepEqual(emailActions(accepted.email), ['CANCEL'])
  const last = await reviewEmail(client, item, { action: 'CANCEL', preview: accepted.email })
  assert.deepEqual(last.email, cancelled)
  assert.deepEqual(calls.slice(1), [
    [path, 'PATCH', { action: 'APPROVE', revision: 0 }],
    [path, 'PATCH', { action: 'CANCEL', revision: 1 }],
  ])
})

test('거절된 초안, 재시도, 발송 중, 발송 종료에는 추가 동작이 없다', async (t) => {
  const calls = mock(t, { ...preview, status: 'REJECTED', revision: 1, allowedActions: [] })
  const result = await reviewEmail(client, item, { action: 'REJECT', preview })
  assert.equal(result.email.status, 'REJECTED')
  assert.deepEqual(calls, [[path, 'PATCH', { action: 'REJECT', revision: 0 }]])
  for (const status of ['CANCELLED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'REJECTED']) {
    assert.deepEqual(emailActions({ ...pending, status }), [])
  }
  assert.deepEqual(emailActions({ ...pending, allowedActions: [] }), [])
  assert.deepEqual(emailActions({ ...pending, cancelUntil: null }), [])
  await assert.rejects(reviewEmail(client, item, { action: 'CANCEL', preview }), { status: 409 })
  assert.equal(calls.length, 1)
})

test('승인 요청 중 본인 이메일이 바뀌면 서버의 발송 생략 결과를 유지한다', async (t) => {
  const skipped = {
    ...preview, revision: 1, status: 'SKIPPED', reasonCode: 'RECIPIENT_CHANGED', allowedActions: [],
  }
  const calls = mock(t, skipped)
  const result = await reviewEmail(client, item, { action: 'APPROVE', preview })
  assert.deepEqual(result.email, skipped)
  assert.deepEqual(emailActions(result.email), [])
  assert.deepEqual(calls, [[path, 'PATCH', { action: 'APPROVE', revision: 0 }]])
})

test('경합·전송 오류는 자동 재전송 없이 한 번만 조회한다', async (t) => {
  const sent = { ...preview, status: 'SENT', revision: 3, allowedActions: [] }
  const calls = mock(t, 409, sent, new TypeError('lost response'), pending)
  const result = await reviewEmail(client, item, { action: 'CANCEL', preview: pending })
  assert.match(result.message, /상태가 바뀌어/)
  assert.equal(result.email.status, 'SENT')
  const lost = await reviewEmail(client, item, { action: 'APPROVE', preview })
  assert.match(lost.message, /다시 불러왔어요/)
  assert.equal(lost.email.status, 'PENDING')
  assert.deepEqual(calls.map((call) => call[1]), ['PATCH', 'GET', 'PATCH', 'GET'])
})

test('본인 초안이 없거나 대상 검토·응답이 다르면 미리보기와 결정을 차단한다', async (t) => {
  const calls = mock(t, 404, { ...preview, reviewId: 'other' }, { ...preview, revision: null })
  await assert.rejects(reviewEmail(client, item), { status: 404 })
  await assert.rejects(reviewEmail(client, item), { status: 502 })
  await assert.rejects(reviewEmail(client, item), { status: 502 })
  await assert.rejects(reviewEmail(client, { ...item, type: 'DEADLINE_APPROACHING' }), { status: 404 })
  await assert.rejects(reviewEmail(client, { ...item, emailStatus: null }), { status: 404 })
  assert.deepEqual(calls.map((call) => call[1]), ['GET', 'GET', 'GET'])
})

const submission = {
  noticeVersionId: 'nv2', officialRevision: '001', checklistStatus: 'READY',
  items: [{ unitCode: 'PROPOSAL', markedSubmitted: false }],
}
const saved = {
  noticeVersionId: 'nv2', officialRevision: '001', item: { unitCode: 'PROPOSAL', markedSubmitted: true },
}
const save = () => saveSubmission(client, 'tr', 'nv2', '001', 'PROPOSAL', true)

test('제출 표시 전 최신 차수만 확인하고 화면에 있던 버전·단위만 저장한다', async (t) => {
  const calls = mock(t, submission, saved)
  await save()
  assert.deepEqual(calls, [
    ['/api/v1/tracked-notices/tr/submission-statuses', 'GET', undefined],
    ['/api/v1/tracked-notices/tr/submission-statuses/PROPOSAL?requireLatest=true', 'PUT',
      { noticeVersionId: 'nv2', markedSubmitted: true }],
  ])
})

test('제출 표시 중 버전·차수 변경, 저장 실패, 응답 불일치는 성공으로 처리하지 않는다', async (t) => {
  const calls = mock(t, { ...submission, noticeVersionId: 'nv3' }, { ...submission, officialRevision: '002' },
    { ...submission, items: [] }, submission, 503, submission, { ...saved, noticeVersionId: 'nv3' })
  for (let n = 0; n < 3; n++) await assert.rejects(save(), { status: 409 })
  assert.equal(calls.filter((call) => call[1] === 'PUT').length, 0)
  await assert.rejects(save(), { status: 503 })
  await assert.rejects(save(), { status: 409 })
})

test('최신 상태 조회와 제출 표시 사이의 정정은 409로 종료하고 새 차수로 자동 재시도하지 않는다', async (t) => {
  const calls = mock(t, submission, 409)
  await assert.rejects(save(), { status: 409 })
  assert.deepEqual(calls.map((call) => call[1]), ['GET', 'PUT'])
  assert.ok(calls[1][0].endsWith('?requireLatest=true'))
})
