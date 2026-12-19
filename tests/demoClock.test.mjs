import test from 'node:test'
import assert from 'node:assert/strict'
import { appNow, shiftedNow } from '../src/api/demoClock.ts'

test('데모 기준 시각에서 실제 경과 시간만큼 흐르고, 비어 있거나 잘못되면 실제 시각을 쓴다', () => {
  const started = Date.parse('2026-12-19T05:00:00Z')
  const later = started + 90_000
  assert.equal(shiftedNow('2026-11-10T00:00:00+09:00', started, later), '2026-11-09T15:01:30.000Z')
  assert.equal(shiftedNow('', started, later), new Date(later).toISOString())
  assert.equal(shiftedNow('not-a-date', started, later), new Date(later).toISOString())
  assert.ok(Math.abs(Date.parse(appNow()) - Date.now()) < 5_000)
})
