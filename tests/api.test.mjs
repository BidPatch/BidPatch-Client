import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient, collect, ApiError } from '../src/api/client.ts'
import { mergeItems, submissionUnits, loadNotice, inProgress } from '../src/api/notices.ts'
import { notificationBadge, notificationRoute } from '../src/api/notifications.ts'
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

test('an uncollected notice displays the notice number and raw collection state', async () => {
  const client = {
    detail: async () => ({
      trackedNoticeId: 'tr',
      noticeNumber: 'R1',
      status: 'ACTIVE',
      latestVersion: null,
      collectionStatus: 'QUEUED',
    }),
  }
  const row = await loadNotice(client, 'tr', new Set())
  assert.equal(row.phase, 'COLLECTING')
  assert.equal(row.collectionStatus, 'QUEUED')
  assert.equal(row.title, 'R1')
  assert.equal(row.agency, '기관 미확인')
  assert.equal(row.revision, null)
  assert.equal(row.deadline, null)
  assert.equal(row.versionId, undefined)
  assert.equal(row.version, 0)
  await assert.rejects(loadNotice(client, 'tr', new Set(), 'unavailable'), (e) => e.status === 404)
})

const collectedVersion = {
  id: 'nv2', versionNumber: 2, officialRevision: '003', title: '수집한 공고',
  noticeAgency: '조달청', bidDeadlineAt: '2026-12-25T01:00:00Z',
  attachments: [{ id: 'a2', fileName: '제안요청서.pdf', sourceUrl: 'https://www.g2b.go.kr/attachment' }],
}
const oldVersion = { id: 'nv1', versionNumber: 1, officialRevision: '002', title: '이전 공고' }

test('last collected notice and attachments stay visible while a new collection runs or fails', async () => {
  for (const collectionStatus of ['QUEUED', 'RUNNING', 'FAILED']) {
    const row = await loadNotice({
      detail: async () => ({
        trackedNoticeId: 'tr', noticeNumber: 'R1', latestVersion: oldVersion, collectionStatus,
        collectionFailure: collectionStatus === 'FAILED' ? { detail: '첨부를 받지 못했습니다.' } : null,
      }),
    }, 'tr', new Set())
    assert.equal(row.title, oldVersion.title)
    assert.equal(row.revision, '002')
    assert.equal(row.collectionStatus, collectionStatus)
    assert.equal(row.phase, collectionStatus === 'FAILED' ? 'FAILED' : 'COLLECTING')
    assert.deepEqual(row.items, [])
    if (collectionStatus === 'FAILED') assert.equal(row.failure, '첨부를 받지 못했습니다.')
  }
  const withAttachments = await loadNotice({
    detail: async () => ({
      trackedNoticeId: 'tr', noticeNumber: 'R1', latestVersion: collectedVersion, collectionStatus: 'RUNNING',
    }),
  }, 'tr', new Set())
  assert.deepEqual(withAttachments.attachments, collectedVersion.attachments)
})

test('collection-only server shows saved data without implying analysis or ignoring access errors', async () => {
  const base = {
    detail: async () => ({
      trackedNoticeId: 'tr', noticeNumber: 'R1', latestVersion: collectedVersion, collectionStatus: 'READY',
    }),
    versions: async () => [collectedVersion, oldVersion],
  }
  const row = await loadNotice({
    ...base,
    checklist: async () => { throw new ApiError(404) },
  }, 'tr', new Set())
  assert.equal(row.phase, 'WAITING_FOR_CHECKLIST')
  assert.equal(row.revision, '003')
  assert.equal(row.collectionStatus, 'READY')
  assert.equal(row.previousRevision, '002')
  assert.deepEqual(row.attachments, collectedVersion.attachments)
  assert.deepEqual(row.versions, [collectedVersion, oldVersion])
  assert.deepEqual(row.items, [])
  for (const status of [0, 401, 403, 502]) {
    await assert.rejects(loadNotice({
      ...base, checklist: async () => { throw new ApiError(status) },
    }, 'tr', new Set()), (e) => e.status === status)
  }
  const withDocsBeforeChecklist = await loadNotice({
    ...base,
    checklist: async () => { throw new ApiError(404) },
    documents: async () => [{
      id: 'd1', fileName: '사전업로드.pdf', mediaType: 'application/pdf', sizeBytes: 512,
      uploadedAt: '2026-12-16T09:00:00Z', replacesDocumentId: null, isCurrent: true,
    }],
  }, 'tr', new Set())
  assert.equal(withDocsBeforeChecklist.phase, 'WAITING_FOR_CHECKLIST')
  assert.equal(withDocsBeforeChecklist.documents.length, 1)
  assert.equal(withDocsBeforeChecklist.documents[0].current, true)
})

test('checklist-enabled server degrades cleanly when review, changes and submission APIs return 404', async () => {
  const uploadedDoc = {
    id: 'doc-1',
    fileName: '기술제안서.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 2048,
    uploadedAt: '2026-12-16T10:00:00Z',
    replacesDocumentId: null,
    isCurrent: true,
  }
  const base = {
    detail: async () => ({
      trackedNoticeId: 'tr',
      noticeNumber: 'R1',
      status: 'ACTIVE',
      latestVersion: collectedVersion,
      collectionStatus: 'READY',
    }),
    versions: async () => [collectedVersion, oldVersion],
    documents: async () => [uploadedDoc],
    review: async () => { throw new ApiError(404) },
    changes: async () => { throw new ApiError(404) },
    submissions: async () => { throw new ApiError(404) },
  }

  const readyRow = await loadNotice({
    ...base,
    checklist: async () => ({
      noticeVersionId: 'nv2',
      status: 'READY',
      checklist: {
        id: 'cl-1',
        noticeVersionId: 'nv2',
        items: [{
          id: 'item-1',
          previousItemId: null,
          title: '제안서 전자제출',
          applicability: '전체 입찰자',
          requiredDocuments: ['기술제안서'],
          criteria: 'PDF 300MB 이하',
          dueAt: '2026-12-25T01:00:00Z',
          submissionMethod: '나라장터',
          evidence: [{
            noticeVersionId: 'nv2',
            attachmentId: 'a2',
            location: '표 1 2행',
            excerpt: '제안서는 마감 전까지 제출한다.',
          }],
        }],
      },
      failure: null,
    }),
  }, 'tr', new Set())
  assert.equal(readyRow.phase, 'NO_UPLOADS')
  assert.equal(readyRow.checklistStatus, 'READY')
  assert.equal(inProgress(readyRow), false)
  assert.equal(readyRow.items.length, 1)
  assert.equal(readyRow.items[0].title, '제안서 전자제출')
  assert.equal(readyRow.items[0].unreviewed, true)
  assert.equal(readyRow.items[0].noticeEvidence.file, '제안요청서.pdf')
  assert.equal(readyRow.documents.length, 1)
  assert.equal(readyRow.documents[0].current, true)
  assert.deepEqual(readyRow.changes, [])
  assert.deepEqual(readyRow.units, [])

  const runningRow = await loadNotice({
    ...base,
    checklist: async () => ({
      noticeVersionId: 'nv2',
      status: 'RUNNING',
      checklist: null,
      failure: null,
    }),
  }, 'tr', new Set())
  assert.equal(runningRow.phase, 'WAITING_FOR_CHECKLIST')
  assert.equal(runningRow.checklistStatus, 'RUNNING')
  assert.equal(inProgress(runningRow), true)

  const failedRow = await loadNotice({
    ...base,
    checklist: async () => ({
      noticeVersionId: 'nv2',
      status: 'FAILED',
      checklist: null,
      failure: { code: 'ANALYSIS_FAILED', detail: '원문 파싱에 실패했습니다.', retryable: false },
    }),
  }, 'tr', new Set())
  assert.equal(failedRow.phase, 'FAILED')
  assert.equal(failedRow.checklistStatus, 'FAILED')
  assert.equal(failedRow.failure, '원문 파싱에 실패했습니다.')
  assert.equal(inProgress(failedRow), false)

  // Explicit reviewId still propagates 404, and non-404 errors are never swallowed.
  const readyClient = {
    ...base,
    checklist: async () => ({
      noticeVersionId: 'nv2',
      status: 'READY',
      checklist: { id: 'cl-1', noticeVersionId: 'nv2', items: [] },
      failure: null,
    }),
  }
  await assert.rejects(
    loadNotice(readyClient, 'tr', new Set(), 'nv2', 'missing-review'),
    (e) => e.status === 404,
  )
  for (const status of [0, 401, 403, 502]) {
    await assert.rejects(
      loadNotice({ ...readyClient, review: async () => { throw new ApiError(status) } }, 'tr', new Set()),
      (e) => e.status === status,
    )
    await assert.rejects(
      loadNotice({ ...readyClient, changes: async () => { throw new ApiError(status) } }, 'tr', new Set()),
      (e) => e.status === status,
    )
    await assert.rejects(
      loadNotice({ ...readyClient, submissions: async () => { throw new ApiError(status) } }, 'tr', new Set()),
      (e) => e.status === status,
    )
  }
})

test('web auth sends X-BidPatch-Client header and credentials only for cookie endpoints', async (t) => {
  const calls = []
  const expiresAt = new Date(Date.now() + 600000).toISOString()
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      credentials: init.credentials,
      clientHeader: init.headers.get('X-BidPatch-Client'),
      auth: init.headers.get('Authorization'),
      body: init.body,
    })
    if (url.endsWith('/auth/login')) {
      return Response.json({ accessToken: 'access-1', expiresAt })
    }
    if (url.endsWith('/auth/refresh')) {
      return Response.json({ accessToken: 'access-2', expiresAt })
    }
    if (url.endsWith('/users/me')) {
      return Response.json({ user: { id: '1', name: '김민지', email: 'minji@example.com' } })
    }
    if (url.endsWith('/auth/logout')) {
      return new Response(null, { status: 204 })
    }
    throw new Error('Unexpected URL: ' + url)
  })

  const anon = createClient('/api/v1')
  const session = await anon.login('minji@example.com', 'password123')
  assert.equal(session.accessToken, 'access-1')
  assert.equal(session.user.id, '1')
  assert.equal('refreshToken' in session, false)

  const restored = await anon.restoreSession()
  assert.equal(restored.accessToken, 'access-2')
  assert.equal(restored.user.email, 'minji@example.com')

  await createClient('/api/v1', restored.accessToken).logout()

  assert.deepEqual(
    calls.map(({ url, credentials, clientHeader, auth, body }) => ({
      url,
      credentials,
      clientHeader,
      auth,
      hasBody: body !== undefined,
    })),
    [
      {
        url: '/api/v1/auth/login',
        credentials: 'include',
        clientHeader: 'web',
        auth: null,
        hasBody: true,
      },
      {
        url: '/api/v1/users/me',
        credentials: 'omit',
        clientHeader: null,
        auth: 'Bearer access-1',
        hasBody: false,
      },
      {
        url: '/api/v1/auth/refresh',
        credentials: 'include',
        clientHeader: 'web',
        auth: null,
        hasBody: false,
      },
      {
        url: '/api/v1/users/me',
        credentials: 'omit',
        clientHeader: null,
        auth: 'Bearer access-2',
        hasBody: false,
      },
      {
        url: '/api/v1/auth/logout',
        credentials: 'include',
        clientHeader: 'web',
        auth: 'Bearer access-2',
        hasBody: false,
      },
    ],
  )
})

test('공고번호 단독 등록과 인증 갱신 이후 같은 본문과 키로 재개하는 요청', async (t) => {
  const calls = []
  const number = 'R26BK01503660'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method || 'GET', init.headers.get('Idempotency-Key'), init.body])
    if (calls.length === 1) return Response.json({ code: 'AUTH_REQUIRED' }, { status: 401 })
    assert.equal(init.headers.get('Authorization'), 'Bearer renewed')
    return Response.json({ importId: '42', status: 'COMPLETED' }, { status: calls.length === 2 ? 202 : 200 })
  })
  const client = createClient('/api/v1', 'old', undefined, undefined, async () => 'renewed')
  const receipt = await client.importNotices([{ noticeNumber: number }], 'key')
  await client.importResult(receipt.importId)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[0], ['/api/v1/tracked-notice-imports', 'POST', 'key', JSON.stringify({ candidates: [{ noticeNumber: number }] })])
  assert.deepEqual(calls[1], calls[0])
  assert.deepEqual(calls[2], ['/api/v1/tracked-notice-imports/42', 'GET', null, undefined])
})

test('서류 검토 실행 API와 NOT_REQUESTED·NEEDS_CONFIRMATION·null nextAction 응답을 처리한다', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method || 'GET'])
    return Response.json(
      { reviewId: 'rev-9', noticeVersionId: 'nv2', checklistId: 'cl-1', status: 'QUEUED' },
      { status: 202 },
    )
  })
  const client = createClient('/api/v1', 'tok')
  const started = await client.startReview('tr')
  assert.deepEqual(calls, [['/api/v1/tracked-notices/tr/review-results', 'POST']])
  assert.equal(started.reviewId, 'rev-9')
  assert.equal(started.status, 'QUEUED')

  assert.equal(inProgress({ phase: 'NOT_REQUESTED' }), false)

  const check = {
    status: 'READY',
    noticeVersionId: 'nv2',
    checklist: {
      id: 'cl-1',
      noticeVersionId: 'nv2',
      items: [
        { id: 'i1', title: '사업자등록증', evidence: [] },
        { id: 'i2', title: '공동수급협정서', evidence: [] },
      ],
    },
  }
  const merged = mergeItems(
    check,
    {
      noticeVersionId: 'nv2',
      status: 'READY',
      history: [],
      nextCursor: null,
      failure: null,
      result: {
        id: 'rev-9',
        noticeVersionId: 'nv2',
        checklistId: 'cl-1',
        documentIds: ['doc-1'],
        completedAt: '2026-12-17T06:00:00Z',
        items: [
          {
            checklistItemId: 'i1',
            status: 'SATISFIED',
            reason: '확인됨',
            nextAction: null,
            noticeEvidence: [],
            documentEvidence: [{ documentId: 'doc-1', location: '1쪽', excerpt: '사업자등록증' }],
          },
          {
            checklistItemId: 'i2',
            status: 'NEEDS_CONFIRMATION',
            reason: '단독 참여 여부 확인 필요',
            nextAction: null,
            noticeEvidence: [],
            documentEvidence: [],
          },
        ],
      },
    },
    [{ id: 'doc-1', name: '증빙.pdf', uploadedAt: '2026-12-17T05:00:00Z', size: 100 }],
    (p) => p,
  )
  assert.equal(merged[0].status, 'MET')
  assert.equal(merged[0].nextAction, '별도 보완 조치가 필요하지 않습니다.')
  assert.equal(merged[1].status, 'CHECK')
  assert.equal(merged[1].nextAction, '제출 요건 확인')

  const notRequestedRow = await loadNotice(
    {
      detail: async () => ({
        trackedNoticeId: 'tr',
        noticeNumber: 'R1',
        status: 'ACTIVE',
        latestVersion: collectedVersion,
        collectionStatus: 'READY',
      }),
      versions: async () => [collectedVersion],
      checklist: async () => check,
      documents: async () => [
        {
          id: 'doc-1',
          fileName: '증빙.pdf',
          mediaType: 'application/pdf',
          sizeBytes: 100,
          uploadedAt: '2026-12-17T05:00:00Z',
          replacesDocumentId: null,
          isCurrent: true,
        },
      ],
      review: async () => ({
        noticeVersionId: 'nv2',
        status: 'NOT_REQUESTED',
        result: null,
        history: [],
        nextCursor: null,
        failure: null,
      }),
      changes: async () => [],
      submissions: async () => ({
        noticeVersionId: 'nv2',
        officialRevision: '003',
        checklistStatus: 'READY',
        items: [],
      }),
    },
    'tr',
    new Set(),
  )
  assert.equal(notRequestedRow.phase, 'NOT_REQUESTED')
  assert.equal(inProgress(notRequestedRow), false)
  assert.equal(notRequestedRow.documents[0].current, true)
  assert.equal(notRequestedRow.items[0].unreviewed, true)
})

test('loadNotice maps all 6 server revision change categories accurately', async () => {
  const v1 = {
    id: 'nv1',
    versionNumber: 1,
    officialRevision: '000',
    title: '공고 V1',
    noticeAgency: '조달청',
    bidDeadlineAt: '2026-12-20T09:00:00Z',
    attachments: [],
  }
  const v2 = {
    ...v1,
    id: 'nv2',
    versionNumber: 2,
    officialRevision: '001',
    title: '공고 V2',
  }
  const categoriesToVerify = [
    ['DOCUMENT', '첨부 변경'],
    ['REQUIREMENT', '요건 변경'],
    ['ELIGIBILITY', '자격 변경'],
    ['DEADLINE', '마감 변경'],
    ['RESUBMISSION', '재제출 안내'],
    ['GENERAL', '일반 변경'],
    ['ATTACHMENT', '첨부 변경'],
  ]
  const loaded = await loadNotice(
    {
      detail: async () => ({
        trackedNoticeId: 'tr',
        noticeNumber: 'R1',
        status: 'ACTIVE',
        latestVersion: v2,
        collectionStatus: 'READY',
      }),
      versions: async () => [v2, v1],
      checklist: async () => ({
        noticeVersionId: 'nv2',
        status: 'READY',
        checklist: { id: 'cl-2', noticeVersionId: 'nv2', items: [] },
        failure: null,
      }),
      documents: async () => [],
      review: async () => ({
        noticeVersionId: 'nv2',
        status: 'NO_UPLOADS',
        result: null,
        history: [],
        nextCursor: null,
        failure: null,
      }),
      changes: async () => [
        {
          changeId: 'chg-1',
          fromVersionId: 'nv1',
          toVersionId: 'nv2',
          detectedAt: '2026-12-18T05:00:00Z',
          comparisonStatus: 'READY',
          changes: categoriesToVerify.map(([category]) => ({
            category,
            kind: 'UPDATED',
            summary: `${category} 변경`,
            checklistItemIds: { before: [], after: [] },
            beforeEvidence: [],
            afterEvidence: [],
          })),
          failure: null,
        },
      ],
      submissions: async () => ({
        noticeVersionId: 'nv2',
        officialRevision: '001',
        checklistStatus: 'READY',
        items: [],
      }),
    },
    'tr',
    new Set(),
  )
  assert.deepEqual(
    loaded.changes.map((c) => c.category),
    categoriesToVerify.map(([, expected]) => expected),
  )
})

test('notification API methods and route/badge helpers match server contract', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), method: init.method ?? 'GET' })
    if (String(url).includes('/notifications/unread-count')) {
      return Response.json({ unreadCount: 2, latestNotificationId: '102' })
    }
    if (String(url).includes('/notifications/102/read')) {
      return Response.json({
        id: '102',
        type: 'REVISION_READY',
        title: '정정공고(001)가 반영되었습니다',
        body: '변경 2건 반영',
        trackedNoticeId: 'tr-1',
        noticeVersionId: 'nv-2',
        changeId: 'chg-1',
        reviewId: null,
        targetTab: 'CHANGES',
        read: true,
        readAt: '2026-12-18T06:00:00Z',
        createdAt: '2026-12-18T05:50:00Z',
      })
    }
    if (String(url).includes('/notifications/read-all')) {
      return Response.json({ updatedCount: 1, readAt: '2026-12-18T06:01:00Z' })
    }
    return Response.json({ items: [], unreadCount: 2, nextCursor: null })
  })

  const client = createClient('https://api.example', 'token-1')
  const count = await client.unreadNotificationCount()
  assert.deepEqual(count, { unreadCount: 2, latestNotificationId: '102' })
  await client.notifications({ unreadOnly: true, limit: 25, cursor: '100' })
  const marked = await client.markNotificationRead('102')
  assert.equal(marked.read, true)
  const readAll = await client.markAllNotificationsRead()
  assert.equal(readAll.updatedCount, 1)

  assert.deepEqual(calls, [
    { url: 'https://api.example/notifications/unread-count', method: 'GET' },
    { url: 'https://api.example/notifications?unreadOnly=true&limit=25&cursor=100', method: 'GET' },
    { url: 'https://api.example/notifications/102/read', method: 'PATCH' },
    { url: 'https://api.example/notifications/read-all', method: 'POST' },
  ])

  assert.deepEqual(notificationBadge('REVISION_READY'), { label: '정정', tone: 'revision' })
  assert.deepEqual(notificationBadge('AUTO_REVIEW_ACTION_REQUIRED'), {
    label: '보완 필요',
    tone: 'warn',
  })
  assert.deepEqual(notificationBadge('CHECKLIST_READY'), { label: '체크리스트', tone: 'done' })
  assert.deepEqual(notificationBadge('COLLECTION_FAILED'), { label: '실패', tone: 'fail' })
  assert.deepEqual(notificationBadge('DEADLINE_APPROACHING'), { label: '마감 임박', tone: 'warn' })
  assert.deepEqual(
    notificationRoute({ ...marked, type: 'DEADLINE_APPROACHING', targetTab: 'SUBMISSION' }, [{ id: 'tr-1' }]),
    { page: 'detail', id: 'tr-1', tab: 'submission' },
  )

  assert.deepEqual(
    notificationRoute(marked, [{ id: 'tr-1' }]),
    { page: 'detail', id: 'tr-1', tab: 'changes' },
  )
  assert.deepEqual(notificationRoute(marked, [{ id: 'other' }]), { page: 'notices' })
})

test('email verification sends code, exchanges it for a token and passes the token on signup', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.get('Authorization') })
    if (url.endsWith('/auth/email-verifications')) {
      return Response.json(
        { email: 'a@b.test', expiresAt: '2030-01-01T00:10:00Z', resendAvailableAt: '2030-01-01T00:01:00Z' },
        { status: 202 },
      )
    }
    if (url.endsWith('/auth/email-verifications/verify')) {
      return Response.json({ email: 'a@b.test', verificationToken: 'tok', expiresAt: '2030-01-01T00:30:00Z' })
    }
    return Response.json({ user: { id: '1', name: '홍', email: 'a@b.test', emailVerifiedAt: '2030-01-01T00:02:00Z' } }, { status: 201 })
  })
  const client = createClient('/api/v1')
  assert.equal((await client.requestEmailVerification('a@b.test')).resendAvailableAt, '2030-01-01T00:01:00Z')
  assert.equal((await client.verifyEmailCode('a@b.test', '012345')).verificationToken, 'tok')
  assert.equal((await client.signup('홍', 'a@b.test', 'password1', 'tok')).user.emailVerifiedAt, '2030-01-01T00:02:00Z')
  assert.deepEqual(calls.map((c) => c.url), [
    '/api/v1/auth/email-verifications',
    '/api/v1/auth/email-verifications/verify',
    '/api/v1/auth/signup',
  ])
  assert.deepEqual(calls[1].body, { email: 'a@b.test', code: '012345' })
  assert.deepEqual(calls[2].body, { name: '홍', email: 'a@b.test', password: 'password1', verificationToken: 'tok' })
  assert.ok(calls.every((c) => c.auth === null))
})

test('email verification errors expose remaining attempts, retry-after and Korean messages', async (t) => {
  const replies = [
    Response.json({ code: 'EMAIL_VERIFICATION_CODE_MISMATCH', remainingAttempts: 3 }, { status: 400 }),
    Response.json({ code: 'RATE_LIMIT_EXCEEDED' }, { status: 429, headers: { 'Retry-After': '42' } }),
    Response.json({ code: 'EMAIL_VERIFICATION_EXPIRED' }, { status: 410 }),
    Response.json({ code: 'MAIL_DELIVERY_FAILED' }, { status: 503 }),
    Response.json({ code: 'EMAIL_VERIFICATION_REQUIRED' }, { status: 400 }),
  ]
  t.mock.method(globalThis, 'fetch', async () => replies.shift())
  const client = createClient('/api/v1')
  const mismatch = await client.verifyEmailCode('a@b.test', '000000').catch((e) => e)
  assert.ok(mismatch instanceof ApiError)
  assert.equal(mismatch.code, 'EMAIL_VERIFICATION_CODE_MISMATCH')
  assert.equal(mismatch.remainingAttempts, 3)
  assert.equal(mismatch.message, '인증코드가 일치하지 않습니다.')
  const limited = await client.requestEmailVerification('a@b.test').catch((e) => e)
  assert.equal(limited.status, 429)
  assert.equal(limited.retryAfter, 42)
  assert.equal(limited.remainingAttempts, undefined)
  assert.match((await client.verifyEmailCode('a@b.test', '000000').catch((e) => e)).message, /만료/)
  assert.match((await client.requestEmailVerification('a@b.test').catch((e) => e)).message, /인증 메일을 보내지 못했습니다/)
  assert.match((await client.signup('홍', 'a@b.test', 'password1', 'old').catch((e) => e)).message, /이메일 인증을 완료/)
})

test('notification preferences PATCH sends the flag with the access token and returns the updated user', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body), auth: init.headers.get('Authorization') })
    return Response.json({ user: { id: '1', name: '홍', email: 'a@b.test', emailNotificationsEnabled: false } })
  })
  const client = createClient('/api/v1', 'access')
  const { user } = await client.updateNotificationPreferences(false)
  assert.equal(user.emailNotificationsEnabled, false)
  assert.deepEqual(calls, [{
    url: '/api/v1/users/me/notification-preferences',
    method: 'PATCH',
    body: { emailNotificationsEnabled: false },
    auth: 'Bearer access',
  }])
})
