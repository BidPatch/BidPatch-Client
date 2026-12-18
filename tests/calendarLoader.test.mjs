import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/api/client.ts'
import { createReviewFollowUp } from '../src/api/calendarRefresh.ts'
import { inProgress, loadCurrentNotice, loadNotice } from '../src/api/notices.ts'
import { buildCalendar } from '../src/dashboard/calendarModel.ts'

const version = {
  id: 'v2', versionNumber: 2, officialRevision: '001', title: '용역',
  bidDeadlineAt: '2026-12-23T08:00:00Z',
}
const dueAt = '2026-12-21T05:00:00Z'
const result = {
  id: 'r2', noticeVersionId: 'v2', checklistId: 'c2', completedAt: '2026-12-17T15:20:00Z',
  documentIds: ['doc'], items: [{ checklistItemId: 'proof', status: 'MISSING' }],
}
const comparison = {
  changeId: 'event-1', detectedAt: '2026-12-16T08:00:00Z',
  fromVersionId: 'v1', toVersionId: 'v2', comparisonStatus: 'READY',
}
const change = {
  category: 'DEADLINE', summary: '기한 변경', beforeEvidence: [], afterEvidence: [],
  checklistItemIds: { before: [], after: [] },
}
const base = {
  detail: async () => ({
    trackedNoticeId: 'n', collectionStatus: 'READY', latestVersion: version, status: 'ACTIVE',
  }),
  versions: async () => [version],
  checklist: async () => ({
    noticeVersionId: 'v2', status: 'READY',
    checklist: { id: 'c2', noticeVersionId: 'v2', items: [{ id: 'proof', dueAt, evidence: [] }] },
  }),
  review: async () => ({
    noticeVersionId: 'v2', status: 'READY', result,
    history: [{ reviewId: 'r2', status: 'READY', createdAt: '2026-12-17T14:50:00Z' }],
  }),
  documents: async () => [{ id: 'doc', fileName: '제안서.pdf' }],
  changes: async () => [{ ...comparison, changes: [change, { ...change, summary: '첨부 교체' }] }],
  submissions: async () => ({ noticeVersionId: 'v2', officialRevision: '001', checklistStatus: 'READY', items: [] }),
}
const fail = (status) => async () => { throw new ApiError(status) }
const load = (client) => loadCurrentNotice({ ...base, ...client }, 'n', new Set())

test('정정 직후 검토 예약 대기 중 렌더링 횟수와 무관하게 버전당 두 번만 추가 조회한다', async () => {
  const check = createReviewFollowUp()
  const n = await load({ review: async () => ({ noticeVersionId: 'v2', status: 'NOT_REQUESTED', result: null }) })
  assert.equal(!!inProgress(n), false)
  for (let i = 0; i < 5; i++) assert.equal(check(n), true)
  assert.equal(check(n, true), true)
  assert.equal(check({ ...n }, true), true)
  assert.equal(check(n), false)
  assert.equal(check(n, true), false)
  assert.equal(check({ ...n, id: 'other' }), true)
  assert.equal(check({ ...n, versionId: 'v3', comparisons: [{ ...comparison, toVersionId: 'v3' }] }), true)
})

test('최초 검토, 이전 버전, 파일 없음, 다른 비교 상태, 실패한 검토는 추가 예약 확인 대상에서 제외한다', async () => {
  const n = await load({ review: async () => ({ noticeVersionId: 'v2', status: 'NOT_REQUESTED', result: null }) })
  const check = createReviewFollowUp()
  for (const except of [
    { comparisons: [] }, { historical: true }, { refreshFailed: true }, { status: 'ENDED' },
    { phase: 'FAILED' }, { phase: 'RUNNING' }, { phase: 'READY' }, { items: [] },
    { checklistStatus: 'FAILED' }, { documents: [{ current: false }] }, { documents: [] },
    { comparisons: [{ ...comparison, toVersionId: 'v1' }] },
    { comparisons: [{ ...comparison, comparisonStatus: 'FAILED' }] },
  ]) assert.equal(check({ ...n, ...except }, true), false)
  assert.equal(check(n), true)
})

test('정정 한 건의 여러 변경점과 최신 검토 완료 시각을 보존한다', async () => {
  const row = await load()
  assert.equal(row.reviewCompletedAt, result.completedAt)
  assert.equal(row.reviewResultId, result.id)
  assert.equal(row.reviewId, undefined)
  assert.deepEqual(row.comparisons, [comparison])
  assert.deepEqual(row.changes.map((item) => item.changeId), ['event-1', 'event-1'])
  assert.deepEqual(row.unavailable, [])
  const calendar = buildCalendar([row])
  assert.equal(calendar.supplementCount, 1)
  assert.equal(calendar.byDay.get('2026-12-16').length, 1)
  assert.equal(calendar.byDay.get('2026-12-16')[0].changes.length, 2)
  assert.equal(calendar.byDay.has('2026-12-17'), false)
  assert.equal(calendar.byDay.get('2026-12-18')[0].type, 'SUPPLEMENT')
  assert.equal(calendar.byDay.get('2026-12-21')[0].type, 'DEADLINE')
  assert.equal(calendar.byDay.get('2026-12-23')[0].type, 'DEADLINE')
})

test('비교 대기·실패·세부 변경 0건인 정정도 감지일을 보존한다', async () => {
  for (const comparisonStatus of ['QUEUED', 'RUNNING', 'FAILED', 'READY']) {
    const metadata = { ...comparison, comparisonStatus }
    const row = await load({
      changes: async () => [{ ...metadata, changes: comparisonStatus === 'READY' ? [] : null }],
    })
    assert.deepEqual(row.comparisons, [metadata])
    assert.deepEqual(row.changes, [])
    assert.equal(inProgress(row), ['QUEUED', 'RUNNING'].includes(comparisonStatus))
  }
})

test('검토를 다시 실행하는 동안 이전 완료 시각이나 보완 결과를 노출하지 않는다', async () => {
  const row = await load({ review: async () => ({ ...await base.review(), status: 'RUNNING' }) })
  assert.equal(row.phase, 'RUNNING')
  assert.equal(row.reviewCompletedAt, undefined)
  assert.equal(row.reviewResultId, undefined)
  assert.equal(row.items[0].unreviewed, true)
})

test('과거 차수 정정도 비교 중이면 갱신하되 재조회 자체가 실패하면 자동 반복을 멈춘다', async () => {
  const row = await load({
    changes: async () => [
      { ...comparison, changes: [] },
      { ...comparison, changeId: 'earlier', toVersionId: 'v1', comparisonStatus: 'RUNNING', changes: null },
    ],
  })
  assert.equal(row.comparisonStatus, 'READY')
  assert.equal(inProgress(row), true)
  assert.equal(inProgress({ ...row, refreshFailed: true }), false)
})

test('검토 결과가 없어도 공고·요건 마감, 정정, 실제 업로드 내역은 살아 있다', async () => {
  for (const status of [0, 404, 429, 503]) {
    const row = await load({ review: fail(status) })
    assert.deepEqual(row.unavailable, ['검토 결과'])
    assert.equal(row.phase, 'FAILED')
    assert.equal(row.documents[0].current, true)
    assert.equal(row.reviewCompletedAt, undefined)
    assert.equal(row.items[0].unreviewed, true)
    assert.equal(row.items[0].requirement.dueAt, dueAt)
    assert.equal(row.deadline, version.bidDeadlineAt)
    assert.deepEqual(row.comparisons, [comparison])
  }
})

test('정정·제출 상태·서류·버전 이력 조회 실패가 현재 검토를 지우지 않는다', async () => {
  const row = await load({
    changes: fail(404), submissions: fail(503), documents: fail(0), versions: fail(500),
  })
  assert.deepEqual(row.unavailable, ['정정 내역', '제출 상태', '검토 서류', '공고 이력'].sort())
  assert.equal(row.phase, 'READY')
  assert.equal(row.items[0].status, 'MISSING')
  assert.equal(row.reviewCompletedAt, result.completedAt)
  assert.equal(row.deadline, version.bidDeadlineAt)
  assert.deepEqual(row.comparisons, [])
})

test('서류 교체와 검토 조회가 겹치면 한 번만 다시 읽고 일치하는 결과로 집계한다', async () => {
  let reads = 0
  const row = await load({
    documents: async () => [{ id: 'new', isCurrent: true, replacesDocumentId: 'doc' }],
    review: async () => ({
      ...await base.review(),
      result: ++reads === 1 ? result : { ...result, id: 'new-review', documentIds: ['new'] },
    }),
  })
  assert.equal(reads, 2)
  assert.equal(row.reviewResultId, 'new-review')
  assert.deepEqual(row.reviewDocumentIds, ['new'])
  assert.equal(buildCalendar([row]).supplementCount, 1)
})

test('계속 다른 서류의 결과가 오면 최신 업무에서 제외하되 과거 검토와 마감을 보존한다', async () => {
  let reads = 0
  const documents = async () => {
    reads++
    return [{ id: 'doc', isCurrent: false }, { id: 'new', isCurrent: true, replacesDocumentId: 'doc' }]
  }
  const row = await load({ documents })
  assert.equal(reads, 2)
  assert.equal(row.phase, 'FAILED')
  assert.deepEqual(row.unavailable, ['검토 결과'])
  assert.equal(row.reviewResultId, undefined)
  assert.equal(row.items[0].unreviewed, true)
  assert.equal(buildCalendar([row]).supplementCount, 0)
  assert.equal(row.deadline, version.bidDeadlineAt)
  const old = await loadNotice({ ...base, documents }, 'n', new Set(), 'v2', 'r2')
  assert.equal(old.reviewResultId, 'r2')
  assert.equal(reads, 3)
})

test('체크리스트 미수신 시 독립적인 정정 내역과 공고 마감만 보존한다', async () => {
  for (const status of [404, 503]) {
    const row = await load({ checklist: fail(status) })
    assert.deepEqual(row.unavailable, ['체크리스트'])
    assert.equal(row.phase, status === 404 ? 'WAITING_FOR_CHECKLIST' : 'FAILED')
    assert.deepEqual(row.comparisons, [comparison])
    assert.deepEqual(row.items, [])
    assert.equal(row.deadline, version.bidDeadlineAt)
    assert.equal(row.reviewCompletedAt, undefined)
  }
})

test('부분 조회에서도 권한 오류와 버전 불일치를 거부하고 과거 검토 조회는 엄격히 유지한다', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(load({ changes: fail(status) }), (e) => e.status === status)
  }
  await assert.rejects(load({
    review: async () => ({ ...await base.review(), result: { ...result, checklistId: 'old' } }),
  }), (e) => e.status === 502)
  await assert.rejects(loadNotice({ ...base, review: fail(404) }, 'n', new Set(), 'v2', 'r1'),
    (e) => e.status === 404)
})
