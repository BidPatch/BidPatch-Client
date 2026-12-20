import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_BYTES, uploadBudget, validatePdf } from '../src/detail/uploadPolicy.ts'

const pdf = new File(['%PDF-1'], '제안서.PDF')
const doc = (id, size, extra = {}) => ({ id, size, name: id + '.pdf', uploadedAt: '', ...extra })

test('확장자와 첫 5바이트를 모두 확인하고 MIME 정보가 없는 PDF도 허용한다', async () => {
  assert.equal(await validatePdf(pdf, []), null)
  assert.match(await validatePdf(new File([pdf], 'file.txt'), []), /\.pdf/)
  for (const content of ['', '%PDF-', ' %PDF-1', '%pdf-1', 'not a pdf']) {
    const file = new File([content], 'file.pdf', { type: 'application/pdf' })
    assert.match(await validatePdf(file, []), /PDF/)
  }
})

test('파일명은 확장자를 포함해 255자까지 허용한다', async () => {
  const named = (name) => validatePdf(new File([pdf], name), [])
  assert.equal(await named('가'.repeat(251) + '.pdf'), null)
  assert.match(await named('가'.repeat(252) + '.pdf'), /255자/)
  for (const name of ['.pdf', '  .pdf', 'dir/file.pdf', 'dir\\file.pdf']) {
    assert.match(await named(name), /파일 이름/)
  }
})

test('현재 서류 합계가 300 MiB면 허용하고 1바이트라도 넘으면 거절한다', async () => {
  assert.equal(MAX_BYTES, 300 * 1024 * 1024)
  const docs = [doc('a', MAX_BYTES - pdf.size - 10), doc('b', 10)]
  assert.equal(await validatePdf(pdf, docs), null)
  assert.match(await validatePdf(new File([pdf, 'x'], pdf.name), docs), /300 MiB/)
})

test('교체 시 이전 버전과 비활성 서류를 제외하고 선택한 현재본 용량만 돌려준다', async () => {
  const current = doc('now', pdf.size, { replacesDocumentId: 'old' })
  const docs = [
    doc('old', MAX_BYTES),
    doc('inactive', MAX_BYTES, { current: false }),
    current,
    doc('other', MAX_BYTES - pdf.size),
  ]
  assert.deepEqual(uploadBudget(docs, 'now'), { used: MAX_BYTES, target: current, available: pdf.size })
  assert.match(await validatePdf(pdf, docs), /300 MiB/)
  assert.equal(await validatePdf(pdf, docs, 'now'), null)
  assert.match(await validatePdf(new File([pdf, 'x'], pdf.name), docs, 'now'), /300 MiB/)
  for (const id of ['old', 'inactive', 'unknown']) {
    assert.match(await validatePdf(pdf, docs, id), /교체할 서류/)
  }
})

test('용량 초과 시 읽기를 건너뛰고 파일 접근 실패 시 안내를 반환한다', async () => {
  let reads = 0
  const file = new File([pdf], pdf.name)
  file.slice = () => {
    reads++
    throw new Error('unavailable')
  }
  assert.match(await validatePdf(file, [doc('full', MAX_BYTES)]), /300 MiB/)
  assert.equal(reads, 0)
  assert.match(await validatePdf(file, []), /읽을 수 없어요/)
  assert.equal(reads, 1)
})
