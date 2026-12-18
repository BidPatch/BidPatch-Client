import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  displayedCandidateKey, selectedCandidates, serializeCandidates, submittedCandidateKey,
} from '../extension/candidate-utils.mjs'
import { originalSelection, retrySelection } from '../extension/import-retry.mjs'

const noticeNumber = 'R26BK01503660'

test('a reread must match the exact displayed revision while Spring matches padded revisions', () => {
  const displayed = { noticeNumber, officialRevision: '1', title: 'title', privateNote: 'excluded' }
  const submitted = { noticeNumber, officialRevision: '001' }
  const selected = new Map([[noticeNumber, displayedCandidateKey(displayed)]])
  assert.deepEqual(selectedCandidates([submitted], selected), [])
  const chosen = selectedCandidates([displayed], selected)
  assert.deepEqual(chosen, [{ noticeNumber, officialRevision: '1' }])
  assert.equal(submittedCandidateKey(displayed), submittedCandidateKey(submitted))
  assert.deepEqual(JSON.parse(serializeCandidates(chosen).body), { candidates: [submitted] })
})

test('an unknown revision stays distinct from an explicitly selected initial revision', () => {
  const unknown = { noticeNumber }
  const initial = { noticeNumber, officialRevision: '000' }
  assert.notEqual(displayedCandidateKey(unknown), displayedCandidateKey(initial))
  assert.notEqual(submittedCandidateKey(unknown), submittedCandidateKey(initial))
  assert.equal(serializeCandidates([initial, unknown]), null)
  assert.deepEqual(originalSelection([{ ...initial, observedRevision: null }]), serializeCandidates([unknown]))
})

test('retry compares the original observation even when Spring collected a later revision', () => {
  const selected = { noticeNumber, officialRevision: '002' }
  const operation = { id: 'original', ...serializeCandidates([selected]) }
  const item = { noticeNumber, officialRevision: '004', outcome: 'FAILED', retryable: true }
  const check = row => retrySelection(operation, { status: 'FAILED', items: [row] }, [operation])
  assert.deepEqual(check({ ...item, observedRevision: '2' }).candidates, [selected])
  assert.deepEqual(check(item).candidates, [selected])
  assert.equal(originalSelection([item]), null)
  for (const observedRevision of ['004', 'invalid', null]) {
    assert.equal(check({ ...item, observedRevision }), undefined)
  }
})
