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

test('기본 글꼴 PDF가 공백 대신 낸 단독 구분자는 검색하되 강조에서 제외한다', () => {
  const runs = ['실적', '\u0001', '2건', '\u0001', '이상']
  assert.deepEqual([...matchingRuns(runs, '실적 2건 이상')], [0, 2, 4])
  assert.deepEqual([...matchingRuns(runs, '실적２건')], [0, 2])
  assert.deepEqual([...matchingRuns(runs, '이상')], [4])
})

test('단어 안의 제어 문자나 다른 미확인 글리프를 공백으로 추정하지 않는다', () => {
  assert.deepEqual([...matchingRuns(['실\u0001적', '2건'], '실적 2건')], [])
  for (const glyph of ['\u0002', '\uFFFD']) {
    assert.deepEqual([...matchingRuns(['실적', glyph, '2건'], '실적 2건')], [])
  }
})

test('여러 PDF 조각에 걸친 한글 음절을 모두 강조하고 음절 일부는 찾지 않는다', () => {
  const runs = ['제목', 'ᄉ', 'ᅵᆯ적', '\n', '２건 이상', '끝']
  assert.deepEqual([...matchingRuns(runs, '실적 2건')], [1, 2, 4])
  assert.deepEqual([...matchingRuns(runs, '시')], [])
  assert.deepEqual([...matchingRuns(['실적'], '실')], [0])
  assert.deepEqual([...matchingRuns(['실적'], 'ᆯ적')], [])
})

test('같은 문구가 여러 번 나오면 결합 문자와 합자도 원래 PDF 조각에 연결한다', () => {
  const runs = ['oﬃcé', ' / ', 'OFFI', 'CE', '\u0301']
  assert.deepEqual([...matchingRuns(runs, 'officé')], [0, 2, 3, 4])
  assert.deepEqual([...matchingRuns(runs, 'office')], [])
  assert.deepEqual([...matchingRuns(['가', '가', '가'], '가가')], [0, 1, 2])
})

test('추출한 텍스트가 없는 쪽에는 표시할 근거가 없다', () => {
  assert.deepEqual([...matchingRuns([], '근거')], [])
  assert.deepEqual([...matchingRuns(['', '\n'], '근거')], [])
})
