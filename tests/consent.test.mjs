import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '../src/api/client.ts'
import { notificationRoute } from '../src/api/notifications.ts'
import { saveSubmission } from '../src/api/notices.ts'
import { reminderEmail } from './emailFixture.mjs'

const client = createClient('/api/v1', 'fixture')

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

test('보완 알림은 구 응답에서도 목록과 읽음만 요청하고 현재 추적 상태로 이동한다', async (t) => {
  for (const item of [reminderEmail, { ...reminderEmail, emailStatus: 'WAITING_APPROVAL' }]) {
    const read = { ...item, read: true, readAt: '2026-12-18T06:05:00Z' }
    const calls = mock(t, { items: [item], unreadCount: 1, nextCursor: null }, read)
    const page = await client.notifications({ limit: 25 })
    assert.deepEqual(await client.markNotificationRead(page.items[0].id), read)
    assert.deepEqual(calls, [
      ['/api/v1/notifications?limit=25', 'GET', undefined],
      ['/api/v1/notifications/notification-1/read', 'PATCH', undefined],
    ])
    assert.deepEqual(notificationRoute(page.items[0], [{ id: 'tr' }]), {
      page: 'detail', id: 'tr', tab: 'checklist',
    })
    assert.deepEqual(notificationRoute(read, [{ id: 'other' }]), { page: 'notices' })
    assert.deepEqual(notificationRoute({ ...read, trackedNoticeId: null }, [{ id: 'tr' }]), { page: 'notices' })
  }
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
