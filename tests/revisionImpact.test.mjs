import assert from 'node:assert/strict'
import test from 'node:test'
import { createDemo, demoSelection } from '../src/demo.ts'
import { previousVersionId, revisionImpact } from '../src/detail/revisionImpact.ts'

const prior = {
  id: 'n',
  version: 1,
  versionId: 'a',
  phase: 'READY',
  reviewDocumentIds: ['d1', 'd2'],
  items: [{ id: 'old', title: '제안서', status: 'MET' }],
}
const current = {
  id: 'n',
  version: 2,
  versionId: 'b',
  phase: 'READY',
  reviewDocumentIds: ['d2', 'd1'],
  versions: [{ id: 'a', versionNumber: 1 }],
  items: [{ id: 'new', title: '제안서', status: 'NEEDS_UPDATE', previousItemId: 'old' }],
  changes: [],
}
const edge = {
  changeId: 'c',
  fromVersionId: 'a',
  toVersionId: 'b',
  beforeIds: ['old'],
  afterIds: ['new'],
}

test('demo system preserves the proof transition and compares the reviewed document sets', () => {
  const notice = createDemo().find((n) => n.id === 'system')
  const id = previousVersionId(notice)
  assert.equal(id, 'system-v1')
  const old = demoSelection(notice, id)
  const result = revisionImpact(old, notice)
  assert.equal(result.files, 'same')
  assert.deepEqual(
    result.changed.map((p) => [p.after.id, p.before.status, p.after.status]),
    [['proof', 'MET', 'NEEDS_UPDATE']],
  )
  assert.equal(previousVersionId(old), undefined)
})

test('refuses incomplete reviews, wrong versions, wrong tracked notices and ambiguous predecessors', () => {
  for (const delta of [
    { phase: 'QUEUED' },
    { phase: 'NO_UPLOADS' },
    { phase: 'FAILED' },
    { refreshFailed: true },
    { unavailable: ['검토 결과'] },
    { checklistStatus: 'RUNNING' },
    { id: 'other' },
  ]) {
    assert.equal(revisionImpact({ ...prior, ...delta }, current), undefined)
    assert.equal(revisionImpact(prior, { ...current, ...delta }), undefined)
  }
  assert.equal(revisionImpact({ ...prior, versionId: 'other' }, current), undefined)
  assert.equal(
    previousVersionId({ ...current, comparisons: [edge, { ...edge, fromVersionId: 'other' }] }),
    undefined,
  )
})

test('compares document IDs independent of order and flags different or unknown file sets', () => {
  assert.equal(revisionImpact(prior, current).files, 'same')
  assert.equal(revisionImpact(prior, { ...current, reviewDocumentIds: ['d1', 'd3'] }).files, 'different')
  assert.equal(revisionImpact(prior, { ...current, reviewDocumentIds: undefined }).files, 'unknown')
  assert.equal(revisionImpact(prior, current).changed.length, 1)
  assert.equal(
    revisionImpact(prior, { ...current, items: [{ ...current.items[0], status: 'MET' }] }).changed.length,
    0,
  )
})

test('uses only verified one-to-one links and avoids matching live titles or equal IDs', () => {
  const unlinked = { ...current, items: [{ ...current.items[0], previousItemId: null }] }
  assert.equal(revisionImpact(prior, { ...unlinked, changes: [edge] }).compared, 1)
  assert.equal(
    revisionImpact(prior, { ...unlinked, changes: [{ ...edge, fromVersionId: 'other' }] }),
    undefined,
  )
  assert.equal(
    revisionImpact(prior, { ...unlinked, items: [{ ...unlinked.items[0], id: 'old' }] }).compared,
    0,
  )
  for (const delta of [
    { beforeIds: [] },
    { afterIds: [] },
    { beforeIds: ['old', 'second'] },
    { afterIds: ['new', 'another'] },
    { beforeIds: ['other'] },
  ]) {
    const result = revisionImpact(prior, { ...current, changes: [{ ...edge, ...delta }] })
    assert.equal(result.compared, 0)
    assert.equal(result.excludedBefore, 1)
    assert.equal(result.excludedAfter, 1)
  }
})

test('rejects duplicate IDs, reused prior links and unreviewed items', () => {
  const item = current.items[0]
  for (const items of [
    [item, item],
    [item, { ...item, id: 'second' }],
    [{ ...item, unreviewed: true }],
  ]) {
    assert.equal(revisionImpact(prior, { ...current, items }).compared, 0)
  }
  assert.equal(
    revisionImpact({ ...prior, items: [{ ...prior.items[0], unreviewed: true }] }, current).compared,
    0,
  )
})
