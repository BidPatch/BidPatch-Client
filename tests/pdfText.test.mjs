import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evidencePage, matchingRuns } from '../src/detail/pdfText.ts'

test('근거 쪽수는 차수나 날짜와 구분한다', () => {
  assert.equal(evidencePage('2026년 요청서 3쪽 표 6'), 3)
  assert.equal(evidencePage('p. 12-13'), 12)
  assert.equal(evidencePage('제 7조'), 1)
})

test('분리된 한글 인용문을 공백과 전각 숫자에 관계없이 찾는다', () => {
  const runs = ['제목', '유사 사업', ' 실적', '２건 이상', '첨부']
  assert.deepEqual([...matchingRuns(runs, '사업실적 2건')], [1, 2, 3])
  assert.deepEqual([...matchingRuns(runs, '   ')], [])
  assert.deepEqual([...matchingRuns(runs, '세 건')], [])
})
