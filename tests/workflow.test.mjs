import test from 'node:test'
import assert from 'node:assert/strict'
import { dateText, daysLeft, demoNow, initialNotices } from '../src/data.ts'
import { hrefFor, parseRoute, setSubmission, finishReview, currentDocs } from '../src/workflow.ts'

const system = initialNotices.find((n) => n.id === 'system')
const extra = {
  id: 'more',
  name: '추가 실적증명서.pdf',
  uploadedAt: demoNow,
  size: 3,
  file: new File(['abc'], '추가 실적증명서.pdf'),
}
const proof = (n) => n.items.find((i) => i.id === 'proof')

test('counts days using the Korean calendar, including at midnight', () => {
  assert.equal(daysLeft('2026-12-12T15:00:00Z', demoNow), 1)
  assert.equal(daysLeft('2026-12-12T14:59:59Z', demoNow), 0)
  assert.equal(daysLeft(null, demoNow), null)
  assert.match(dateText('2026-12-12T08:00:00Z'), /17:00/)
  assert.equal(dateText(null), '미확인')
})

test('routes preserve target item, tab and filter across refresh', () => {
  const route = { page: 'detail', id: 'system', tab: 'changes', itemId: 'a b&가' }
  assert.deepEqual(parseRoute(hrefFor(route)), route)
  assert.deepEqual(parseRoute('#/notices?filter=urgent'), { page: 'notices', filter: 'urgent' })
  assert.deepEqual(parseRoute('#/detail'), { page: 'home' })
  assert.deepEqual(parseRoute('#/not-a-page'), { page: 'home' })
})

test('달력 날짜를 URL에 보존하고 유효하지 않은 날짜는 오늘로 되돌린다', () => {
  const target = { page: 'home', calendarDay: '2028-02-29' }
  assert.deepEqual(parseRoute(hrefFor(target)), target)
  for (const invalid of ['2026-02-29', '2026-13-01', '2026-12-01T00:00:00Z', 'not-a-date'])
    assert.deepEqual(parseRoute('#/home?calendarDay=' + invalid), { page: 'home' })
})

test('each correction with a requirement links to an existing item', () => {
  assert.equal(new Set(initialNotices.map((n) => n.id)).size, initialNotices.length)
  for (const n of initialNotices) {
    for (const c of n.changes) if (c.itemId) assert.ok(n.items.some((i) => i.id === c.itemId))
  }
})

test('adding evidence resolves only the simulated task, removing it reverses the outcome', () => {
  const reviewed = finishReview({
    ...system,
    phase: 'REVIEWING',
    documents: [extra, ...system.documents],
  })
  assert.equal(proof(reviewed).status, 'MET')
  assert.equal(proof(system).status, 'NEEDS_UPDATE')
  assert.deepEqual(reviewed.units, system.units)
  assert.equal(proof(finishReview({ ...reviewed, documents: system.documents })).status, 'NEEDS_UPDATE')
})

test('replacing one document is different from adding another', () => {
  const replacement = { ...extra, replacesDocumentId: 'proof-original' }
  const documents = [replacement, ...system.documents]
  assert.equal(currentDocs(documents).length, system.documents.length)
  assert.equal(proof(finishReview({ ...system, documents })).status, 'CHECK')
  assert.equal(proof(finishReview({ ...system, documents: [] })).status, 'MISSING')
})

test('an unrelated upload does not satisfy proof', () => {
  const documents = [{ ...extra, name: '기타서류.pdf' }, ...system.documents]
  assert.equal(proof(finishReview({ ...system, documents })).status, 'NEEDS_UPDATE')
})

test('submission marks are independent from review, unknown revision is guarded', () => {
  const marked = setSubmission(system, 'PROOF', true)
  assert.equal(marked.units[0].markedAt, demoNow)
  assert.equal(marked.items, system.items)
  assert.equal(setSubmission(marked, 'PROOF', false).units[0].markedAt, null)
  const unknown = { ...system, revision: null }
  assert.equal(setSubmission(unknown, 'PROOF', true), unknown)
})

test('직접 등록은 번호만 미리 채우고 예전 결과 경로는 조회 전용으로 해석한다', () => {
  const route = { page: 'notices', filter: 'import', noticeNumber: 'R26BK01503660' }
  assert.deepEqual(parseRoute(hrefFor(route)), route)
  assert.deepEqual(parseRoute(hrefFor({ ...route, importId: 'job' })), {
    page: 'notices', filter: 'import', importId: 'job',
  })
  assert.equal(parseRoute('#/notices?noticeNumber=ignored').noticeNumber, undefined)
})
