import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCalendar,
  kstDay,
  kstTime,
  monthDays,
  pastActiveDeadline,
  revisionLabel,
  shiftMonth,
} from '../src/dashboard/calendarModel.ts'

const at = '2026-12-17T00:05:00+09:00'
const day = '2026-12-17'
const notice = {
  id: 'notice',
  status: 'ACTIVE',
  phase: 'READY',
  items: [],
  changes: [],
  deadline: null,
}
const comparison = {
  changeId: 'a',
  fromVersionId: 'v1',
  toVersionId: 'v2',
  detectedAt: at,
  comparisonStatus: 'READY',
}
const finding = { id: 'proof', title: '실적증명서', status: 'NEEDS_UPDATE' }

test('서버의 진행 상태가 늦게 갱신되면 한국 시간 기준으로 마감 경과만 알린다', () => {
  const active = { ...notice, deadline: '2026-12-17T17:00:00' }
  assert.equal(pastActiveDeadline(active, '2026-12-17T07:59:59Z'), false)
  assert.equal(pastActiveDeadline(active, '2026-12-17T08:00:00Z'), true)
  assert.equal(pastActiveDeadline({ ...active, status: 'ENDED' }, '2026-12-18'), false)
  assert.equal(pastActiveDeadline({ ...active, historical: true }, '2026-12-18'), false)
  assert.equal(pastActiveDeadline({ ...active, deadline: day }, '2026-12-17T14:59:59Z'), false)
  assert.equal(pastActiveDeadline({ ...active, deadline: day }, '2026-12-17T15:00:00Z'), true)
  assert.equal(pastActiveDeadline({ ...active, deadline: '2026-02-30' }, '2026-12-18'), false)
})

test('정정 상세는 비교한 두 버전을 기준으로 같은 공식 차수 안의 변경을 구분한다', () => {
  const first = { id: 'v1', versionNumber: 1, officialRevision: '001' }
  const second = { id: 'v2', versionNumber: 2, officialRevision: '001' }
  const third = { id: 'v3', versionNumber: 3, officialRevision: '002' }
  const n = { ...notice, revision: '002', previousRevision: '001', versions: [third, second, first] }
  assert.equal(revisionLabel({ ...comparison, notice: n }), '001차 내 변경 · V1 → V2')
  assert.equal(revisionLabel({ notice: n, fromVersionId: 'v2', toVersionId: 'v3' }), '001차 → 002차')
  assert.equal(revisionLabel({ notice: n, fromVersionId: 'unknown', toVersionId: 'v2' }), '')
  assert.equal(revisionLabel({ notice: n }), '001차 → 002차')
})

test('Korean midnight and a missing time zone are independent of the browser location', () => {
  assert.equal(kstDay('2026-12-31T14:59:59Z'), '2026-12-31')
  assert.equal(kstDay('2026-12-31T15:00:00Z'), '2027-01-01')
  assert.equal(kstTime('2026-12-31T15:00:00Z'), '00:00')
  assert.equal(kstTime('2026-12-17T17:00:00'), '17:00')
  assert.equal(kstDay(at), day)
  assert.equal(kstTime(day), '')
  for (const value of ['', '미확인', '2026-02-30T00:00:00Z', '2026-01-42']) {
    assert.equal(kstDay(value), '')
    assert.equal(kstTime(value), '')
  }
})

test('month grids include full Sunday to Saturday weeks and clamp month-end selection', () => {
  const feb = monthDays('2024-02-20')
  assert.equal(feb.length, 35)
  assert.equal(feb[0], '2024-01-28')
  assert.equal(feb.at(-1), '2024-03-02')
  assert.ok(feb.includes('2024-02-29'))
  assert.equal(monthDays('2026-02-01').length, 28)
  assert.equal(monthDays('2026-08-01').length, 42)
  assert.equal(shiftMonth('2024-01-31', 1), '2024-02-29')
  assert.equal(shiftMonth('2025-03-31', -1), '2025-02-28')
  assert.equal(shiftMonth('2026-12-30', 1), '2027-01-30')
  assert.equal(shiftMonth('2026-01-05', -1), '2025-12-05')
})

test('comparisons stay visible before an agent result and after failure, with one row per changeId', () => {
  const changes = [
    { id: 'a-0', changeId: 'a', summary: '마감 연장' },
    { id: 'a-1', changeId: 'a', summary: '요건 추가' },
  ]
  const comparisons = [
    comparison,
    { ...comparison, changeId: 'b', comparisonStatus: 'RUNNING' },
    { ...comparison, changeId: 'c', comparisonStatus: 'FAILED', failure: { message: '비교 실패' } },
  ]
  const ended = { ...notice, status: 'ENDED', changes, comparisons }
  const events = buildCalendar([ended, ended]).byDay.get(day)
  assert.equal(events.length, 3)
  assert.equal(events[0].type, 'REVISION')
  assert.equal(events[0].toVersionId, 'v2')
  assert.deepEqual(events[0].changes, changes)
  assert.equal(events[1].comparisonStatus, 'RUNNING')
  assert.equal(events[2].comparisonStatus, 'FAILED')
  assert.deepEqual(events[1].changes, [])
  assert.deepEqual(events[2].changes, [])
  assert.equal(new Set(events.map((event) => event.id)).size, 3)
})

test('standalone demo revisions use detection time even when no review exists', () => {
  const change = { id: 'rev-1', detectedAt: at, summary: '웹 접근성 기준 변경' }
  const demo = { ...notice, phase: 'NO_UPLOADS', changes: [change] }
  const events = buildCalendar([demo]).byDay.get(day)
  assert.equal(events.length, 1)
  assert.deepEqual(events[0].changes, [change])
})

test('pending totals count individual findings, supplements group by current notice and review', () => {
  const reviewed = {
    ...notice,
    reviewCompletedAt: at,
    items: [
      finding,
      finding,
      { id: 'proposal', status: 'MISSING' },
      { id: 'confirm', status: 'CHECK' },
      { id: 'skipped', status: 'CHECK', unreviewed: true },
      { id: 'valid', status: 'MET' },
    ],
  }
  const other = { ...reviewed, id: 'other', reviewCompletedAt: undefined, items: [finding] }
  const calendar = buildCalendar([reviewed, other, { ...reviewed, historical: true }])
  assert.equal(calendar.supplementCount, 3)
  assert.equal(calendar.checkCount, 1)
  assert.equal(calendar.byDay.size, 1)
  const [event] = calendar.byDay.get(day)
  assert.equal(event.type, 'SUPPLEMENT')
  assert.deepEqual(event.items.map((item) => item.id), ['proof', 'proposal'])
  const reviewedAgain = { ...reviewed, reviewCompletedAt: '2027-01-01T09:00:00+09:00' }
  assert.deepEqual([...buildCalendar([reviewedAgain]).byDay.keys()], ['2027-01-01'])
  for (const update of [
    { status: 'UNKNOWN' },
    { status: 'ENDED' },
    { phase: 'RUNNING' },
    { phase: 'FAILED' },
    { items: [{ ...finding, status: 'MET' }] },
  ]) {
    const next = buildCalendar([{ ...reviewedAgain, ...update }])
    assert.equal(next.supplementCount + next.checkCount, 0)
    assert.equal(next.byDay.size, 0)
  }
})

test('same instant merges labels, distinct deadlines survive even when later than the main deadline', () => {
  const due = (title, dueAt) => ({ title, requirement: { dueAt }, status: 'MET' })
  const tracked = {
    ...notice,
    deadline: '2026-12-17T17:00:00+09:00',
    items: [
      due('기술제안서', '2026-12-17T08:00:00Z'),
      due('협정서', '2026-12-17T10:00:00+09:00'),
      due('추가 서류', '2026-12-18T10:00:00+09:00'),
      due('미확인', 'invalid'),
    ],
  }
  const calendar = buildCalendar([tracked])
  assert.equal(calendar.byDay.size, 2)
  const events = calendar.byDay.get(day)
  assert.deepEqual(events.map((event) => kstTime(event.at)), ['10:00', '17:00'])
  assert.deepEqual(events[0].labels, ['협정서'])
  assert.deepEqual(events[1].labels, ['입찰서 제출', '기술제안서'])
  assert.equal(calendar.byDay.get('2026-12-18')[0].type, 'DEADLINE')
  const ended = { ...notice, status: 'ENDED', id: 'past', deadline: tracked.deadline }
  assert.equal(buildCalendar([tracked, ended]).byDay.get(day).length, 3)
  const moved = buildCalendar([{ ...ended, deadline: '2026-12-22T05:00:00Z' }])
  assert.deepEqual([...moved.byDay.keys()], ['2026-12-22'])
})

test('a date-only deadline never merges with midnight or hides a review on the same date', () => {
  const tracked = {
    ...notice,
    deadline: day,
    comparisons: [comparison],
    reviewCompletedAt: '2026-12-17T08:00:00Z',
    items: [{ ...finding, requirement: { dueAt: '2026-12-16T15:00:00Z' } }],
  }
  const events = buildCalendar([tracked]).byDay.get(day)
  assert.deepEqual(events.map((e) => e.type), ['DEADLINE', 'DEADLINE', 'REVISION', 'SUPPLEMENT'])
  assert.deepEqual(events.map((e) => kstTime(e.at)), ['', '00:00', '00:05', '17:00'])
})
