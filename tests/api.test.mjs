import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient, collect, ApiError } from '../src/api/client.ts'
import { mergeItems, submissionUnits, loadNotice, inProgress } from '../src/api/notices.ts'
import { reviewDemoView, shouldRetryReviewPoll } from '../src/api/reviewDemo.ts'
import { demoSelection, createDemo, completeDemo } from '../src/demo.ts'
import {
  currentDocs,
  replaceDocument,
  deleteDocument,
  setSubmission,
  parseRoute,
  hrefFor,
} from '../src/workflow.ts'

test('cursor pagination rejects loops and encodes identifiers and candidate revisions', async (t) => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    urls.push(url)
    assert.equal(init.headers.get('Authorization'), 'Bearer test')
    if (init.method === 'POST') {
      assert.equal(init.headers.get('Idempotency-Key'), 'import-1')
      assert.deepEqual(JSON.parse(init.body), {
        candidates: [{ noticeNumber: 'R001', officialRevision: '001' }],
      })
      return Response.json({ importId: 'job', status: 'QUEUED' })
    }
    return Response.json({ items: [urls.length], nextCursor: urls.length === 1 ? 'b& a' : null })
  })
  const client = createClient('/api/v1', 'test')
  assert.deepEqual(await client.versions('a/b'), [1, 2])
  assert.equal(urls[1], '/api/v1/tracked-notices/a%2Fb/versions?cursor=b%26+a')
  assert.equal(
    (await client.importNotices([{ noticeNumber: 'R001', officialRevision: '001' }], 'import-1'))
      .importId,
    'job',
  )
  await assert.rejects(
    collect(async () => ({ items: [], nextCursor: 'same' })),
    ApiError,
  )
})
test('replacement sends a single file and latest document id, conflicts use safe local copy', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/v1/tracked-notices/tr/documents')
    assert.equal(init.body.getAll('file').length, 1)
    assert.equal(init.body.get('replacesDocumentId'), 'd1')
    assert.equal(init.headers.get('Content-Type'), null)
    assert.equal(init.headers.get('Idempotency-Key'), 'k1')
    return Response.json(
      { error: { code: 'DOCUMENT_NOT_CURRENT', message: 'private' } },
      { status: 409 },
    )
  })
  await assert.rejects(
    createClient('/api/v1', 'test').upload('tr', new File(['data'], 'b.pdf'), 'd1', 'k1'),
    (e) => e.status === 409 && e.code === 'DOCUMENT_NOT_CURRENT' && !e.message.includes('private'),
  )
})
test('multi-step replacements never revive, empty state retains review and submission history', () => {
  const initial = createDemo()[0]
  const [first, other] = initial.documents
  const middle = { ...first, id: 'B', replacesDocumentId: first.id }
  const last = { ...first, id: 'C', replacesDocumentId: 'B' }
  const all = replaceDocument(replaceDocument(initial.documents, middle), last)
  const remaining = deleteDocument(deleteDocument(all, 'B'), 'C')
  assert.deepEqual(currentDocs(remaining), [other])
  const empty = completeDemo({ ...initial, documents: deleteDocument(remaining, other.id) })
  assert.equal(empty.phase, 'NO_UPLOADS')
  assert.equal(currentDocs(empty.documents).length, 0)
  assert.equal(empty.history.length, 1)
  const marked = setSubmission(empty, 'PRICE_BID', true)
  const archived = demoSelection(marked, marked.versionId, 'demo-1')
  assert.equal(archived.historical, true)
  assert.deepEqual(archived.reviewDocumentIds, [first.id, other.id])
  assert.equal(setSubmission(archived, 'PRICE_BID', false), archived)
  assert.ok(marked.units.find((u) => u.code === 'PRICE_BID').markedAt)
  assert.equal(
    demoSelection(marked, 'system-v1').units.find((u) => u.code === 'PRICE_BID').markedAt,
    null,
  )
})
test('deep links retain historic review, import result and escaped ids', () => {
  const route = {
    page: 'detail',
    tab: 'checklist',
    id: 'tr',
    itemId: 'item',
    versionId: 'nv&1',
    reviewId: 'r+1',
  }
  assert.deepEqual(parseRoute(hrefFor(route)), route)
  assert.deepEqual(parseRoute('#/notices?importId=imp'), {
    page: 'notices',
    filter: 'import',
    importId: 'imp',
  })
})
test('unreviewed requirements, mismatched snapshots, in-flight jobs and revision guards', () => {
  const check = {
    status: 'READY',
    noticeVersionId: 'nv',
    checklist: { id: 'cl', noticeVersionId: 'nv', items: [{ id: 'req', title: '증빙', evidence: [] }] },
  }
  const review = { status: 'NO_UPLOADS', result: null }
  assert.equal(mergeItems(check, review, [], (p) => p)[0].unreviewed, true)
  assert.throws(
    () => mergeItems(check, { status: 'READY', result: { checklistId: 'old' } }, [], (p) => p),
    ApiError,
  )
  for (const phase of ['QUEUED', 'WAITING_FOR_CHECKLIST', 'RUNNING', 'COLLECTING'])
    assert.ok(inProgress({ phase }))
  assert.equal(inProgress({ phase: 'NO_UPLOADS' }), false)
  assert.deepEqual(submissionUnits({ checklistStatus: 'RUNNING' }, { officialRevision: '001' }), [])
  assert.throws(
    () =>
      submissionUnits(
        { checklistStatus: 'READY', noticeVersionId: 'nv', officialRevision: '000' },
        { id: 'nv', officialRevision: '001' },
      ),
    ApiError,
  )
})
test('no latest version does not trigger nonexistent dependent resources', async () => {
  const row = await loadNotice(
    {
      detail: async () => ({
        trackedNoticeId: 'tr',
        noticeNumber: 'R1',
        latestVersion: null,
        collectionStatus: 'RUNNING',
      }),
    },
    'tr',
    new Set(),
  )
  assert.equal(row.phase, 'COLLECTING')
  assert.equal(row.revision, null)
})

test('review results preserve a null action, confirmation status and all evidence', () => {
  const noticeProof = (location) => ({ noticeVersionId: 'nv', attachmentId: null, location, excerpt: '공고 근거' })
  const fileProof = (documentId) => ({ documentId, location: '1쪽', excerpt: '서류 근거' })
  const noticeEvidence = [noticeProof('1쪽'), noticeProof('2쪽')]
  const documentEvidence = [fileProof('doc-1'), fileProof('doc-2')]
  const check = {
    status: 'READY',
    noticeVersionId: 'nv',
    checklist: {
      id: 'cl',
      noticeVersionId: 'nv',
      items: [
        { id: 'agreement', title: '공동수급협정서', evidence: noticeEvidence },
        { id: 'proof', title: '실적증명서', evidence: noticeEvidence },
      ],
    },
  }
  const review = {
    status: 'READY',
    result: {
      checklistId: 'cl',
      noticeVersionId: 'nv',
      items: [
        {
          checklistItemId: 'agreement',
          status: 'SATISFIED',
          reason: '단독 입찰이라 협정서 제출 대상이 아닙니다.',
          nextAction: null,
          noticeEvidence,
          documentEvidence,
        },
        {
          checklistItemId: 'proof',
          status: 'CHECK',
          reason: '완료 상태를 확인하기 어렵습니다.',
          nextAction: '실적 기간을 확인해 주세요.',
          noticeEvidence: [],
          documentEvidence: [],
        },
      ],
    },
  }
  const docs = [{ id: 'doc-1', name: '입찰서.pdf' }, { id: 'doc-2', name: '제안서.docx' }]
  const [satisfied, checkRequired] = mergeItems(check, review, docs, (e) => e)
  assert.equal(satisfied.status, 'MET')
  assert.equal(satisfied.nextAction, null)
  assert.deepEqual(satisfied.noticeEvidenceList, noticeEvidence)
  assert.deepEqual(satisfied.documentEvidenceList.map((e) => e.file), ['입찰서.pdf', '제안서.docx'])
  assert.equal(checkRequired.status, 'CHECK')
  assert.equal(checkRequired.nextAction, '실적 기간을 확인해 주세요.')
  assert.deepEqual(checkRequired.noticeEvidenceList, noticeEvidence)
})

test('failed review displays Spring guidance and leaves checklist items unreviewed', async () => {
  const version = { id: 'nv', officialRevision: null }
  const message = '파일을 읽을 수 없습니다. 제출서류.pdf를 다시 업로드해 주세요.'
  const notice = await loadNotice(
    {
      detail: async () => ({ trackedNoticeId: 'tr', latestVersion: version }),
      versions: async () => [version],
      checklist: async () => ({
        status: 'READY',
        noticeVersionId: 'nv',
        checklist: { id: 'cl', noticeVersionId: 'nv', items: [{ id: 'req', title: '요건', evidence: [] }] },
      }),
      review: async () => ({
        status: 'FAILED',
        noticeVersionId: 'nv',
        result: null,
        failure: { code: 'DOCUMENT_NOT_FOUND', message, retryable: false },
      }),
      documents: async () => [],
      changes: async () => [],
      submissions: async () => ({ checklistStatus: null }),
    },
    'tr',
    new Set(),
  )
  assert.equal(notice.phase, 'FAILED')
  assert.equal(notice.failure, message)
  assert.equal(notice.items[0].unreviewed, true)
})

test('example review sends only the scenario and maps the saved status and evidence', async (t) => {
  const version = '10'
  const noticeEvidence = [{ noticeVersionId: version, attachmentId: null, location: '공고 1쪽', excerpt: '단독 입찰 조건' }]
  const bundle = {
    started: false,
    checklist: {
      noticeVersionId: version,
      status: 'READY',
      checklist: {
        id: '20',
        noticeVersionId: version,
        items: [{ id: '30', title: '신청 구분', evidence: noticeEvidence }],
      },
    },
    documents: [{ id: '40', fileName: '예제.pdf', sizeBytes: 300, uploadedAt: '2026-12-13', replacesDocumentId: null }],
    review: { noticeVersionId: version, history: [], nextCursor: null, status: 'NO_UPLOADS', result: null, failure: null },
  }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, method: init.method ?? 'GET' })
    assert.equal(init.body, undefined)
    assert.equal(init.headers.get('Authorization'), null)
    if (requests.length === 1) return Response.json(bundle)
    const review = { ...bundle.review, status: 'QUEUED' }
    if (requests.length === 3) {
      review.status = 'READY'
      review.result = {
        id: '50',
        checklistId: '20',
        noticeVersionId: version,
        documentIds: ['40'],
        items: [{
          checklistItemId: '30',
          status: 'SATISFIED',
          reason: '단독 입찰이라 협정서 제출 대상이 아닙니다.',
          nextAction: null,
          noticeEvidence,
          documentEvidence: [{ documentId: '40', location: '1쪽', excerpt: '단독 입찰' }],
        }],
      }
    }
    if (requests.length === 4) {
      review.status = 'FAILED'
      review.failure = { message: '예제 파일을 읽을 수 없습니다. 파일을 다시 업로드해 주세요.' }
    }
    return Response.json({ ...bundle, started: true, review })
  })
  const client = createClient('/api/v1')
  assert.equal(reviewDemoView(await client.demoReview('example')), undefined)
  const pending = reviewDemoView(await client.demoReview('example', true))
  assert.equal(pending.phase, 'QUEUED')
  assert.equal(pending.items[0].unreviewed, true)
  const saved = reviewDemoView(await client.demoReview('example'))
  assert.equal(saved.phase, 'READY')
  assert.equal(saved.items[0].status, 'MET')
  assert.equal(saved.items[0].nextAction, null)
  assert.equal(saved.items[0].noticeEvidence.excerpt, '단독 입찰 조건')
  assert.equal(saved.items[0].documentEvidence.file, '예제.pdf')
  const failed = reviewDemoView(await client.demoReview('unreadable', true))
  assert.equal(failed.phase, 'FAILED')
  assert.match(failed.failure, /다시 업로드/)
  assert.deepEqual(requests, [
    { method: 'GET', url: '/api/v1/demo/reviews/example' },
    { method: 'POST', url: '/api/v1/demo/reviews/example' },
    { method: 'GET', url: '/api/v1/demo/reviews/example' },
    { method: 'POST', url: '/api/v1/demo/reviews/unreadable' },
  ])
})

test('historical demo selection keeps the matching documents and does not leak the current failure', () => {
  const original = createDemo().find(({ id }) => id === 'system')
  const current = {
    ...original,
    phase: 'FAILED',
    failure: 'unreadable-proof.docx 원문을 분석할 수 없습니다.',
    documents: [{ id: '40', name: 'unreadable-proof.docx', size: 91, uploadedAt: '2026-12-13' }],
  }

  assert.equal(demoSelection(original, undefined, undefined, current), current)
  for (const historical of [
    demoSelection(original, original.versions[1].id, undefined, current),
    demoSelection(original, undefined, 'demo-1', current),
  ]) {
    assert.equal(historical.historical, true)
    assert.equal(historical.failure, undefined)
    assert.deepEqual(historical.documents, original.documents)
    assert.deepEqual(historical.documents.map(({ id }) => id), historical.reviewDocumentIds)
  }
})

test('review polling retries bounded transient errors and stops for invalid responses', async (t) => {
  for (const status of [0, 408, 429, 500, 502, 503, 504]) {
    assert.equal(shouldRetryReviewPoll(new ApiError(status), 0), true)
    assert.equal(shouldRetryReviewPoll(new ApiError(status), 2), true)
    assert.equal(shouldRetryReviewPoll(new ApiError(status), 3), false)
  }
  for (const status of [400, 401, 403, 404, 409]) {
    assert.equal(shouldRetryReviewPoll(new ApiError(status), 0), false)
  }
  t.mock.method(globalThis, 'fetch', async () => new Response('unexpected document'))
  await assert.rejects(createClient('/api/v1').demoReview('example'), (err) => {
    assert.equal(err.code, 'INVALID_RESPONSE')
    assert.equal(shouldRetryReviewPoll(err, 0), false)
    return true
  })
})

test('an explicit review retry attempt is sent only on POST', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, method: init.method ?? 'GET' })
    return Response.json({ started: false, retryAttemptId: null })
  })
  const client = createClient('/api/v1')
  await client.demoReview('example', true, 'review attempt/1')
  await client.demoReview('example', false, 'review attempt/1')
  await client.demoReview('unreadable', true)
  assert.deepEqual(requests, [
    { method: 'POST', url: '/api/v1/demo/reviews/example?retryAttemptId=review+attempt%2F1' },
    { method: 'GET', url: '/api/v1/demo/reviews/example' },
    { method: 'POST', url: '/api/v1/demo/reviews/unreadable' },
  ])
})
