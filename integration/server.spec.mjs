import { test, expect } from '@playwright/test'
const btn = (page, name) => page.getByRole('button', { name, exact: true })
const tab = (page, name) => page.getByRole('tab', { name })
const user = { id: 'usr', name: '김민지', email: 'user@example.com' }
const at = '2026-12-12T01:00:00Z'
const version = {
  id: 'nv2',
  versionNumber: 2,
  officialRevision: '001',
  title: '검증용 용역',
  bidDeadlineAt: '2030-12-20T09:00:00Z',
  noticeAgency: '발주기관',
  demandAgency: '수요기관',
  sourceUrl: 'https://example.com/notice',
  attachments: [{ id: 'att', fileName: '요청서.pdf' }],
}
const old = {
  id: 'nv1',
  versionNumber: 1,
  officialRevision: '000',
  title: '이전 용역',
  bidDeadlineAt: version.bidDeadlineAt,
}
const tracked = {
  trackedNoticeId: 'tr',
  noticeNumber: 'R26TEST',
  status: 'ACTIVE',
  trackedAt: at,
  latestVersion: version,
  collectionStatus: 'READY',
}
const evidence = {
  noticeVersionId: 'nv2',
  attachmentId: 'att',
  location: '3쪽',
  excerpt: '실적 2건 이상',
}
const checklist = {
  id: 'cli',
  title: '실적 요건',
  applicability: '입찰자 공통',
  criteria: '2026년 수행 실적',
  requiredDocuments: ['실적 서류'],
  dueAt: '2030-12-17T08:00:00Z',
  submissionMethod: '전자우편',
  evidence: [evidence],
}
async function mock(page) {
  const state = {
    expired: false,
    signedIn: false,
    signupRequests: 0,
    rejectRefresh: false,
    refreshes: 0,
    posted: [],
    marked: false,
    docs: [],
    retries: 0,
    removed: false,
    loggedOut: false,
    poll: 0,
  }
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname.slice('/api/v1'.length)
    const json = (data, status = 200) => route.fulfill({ status, json: data })
    const done = () => route.fulfill({ status: 204 })
    const list = (items) => json({ items, nextCursor: null })
    const id = url.searchParams.get('noticeVersionId') || 'nv2'
    const past = id === 'nv1'
    if (p === '/auth/signup') {
      state.signupRequests++
      expect(req.postDataJSON()).toEqual({ name: user.name, email: user.email, password: 'test-abc' })
      return json({ user }, 201)
    }
    if (p === '/auth/login') {
      expect(req.postDataJSON()).toEqual({ email: user.email, password: 'test-abc' })
      expect(req.headers()['x-bidpatch-client']).toBe('web')
      state.signedIn = true
      return json({
        accessToken: 'fixture-only',
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      })
    }
    if (p === '/auth/refresh') {
      expect(req.headers()['x-bidpatch-client']).toBe('web')
      expect(req.postData()).toBeNull()
      expect(req.headers().authorization).toBeUndefined()
      if (!state.signedIn || state.rejectRefresh) return json({ code: 'AUTH_REQUIRED' }, 401)
      state.refreshes++
      state.expired = false
      return json({
        accessToken: 'fixture-refreshed',
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      })
    }
    expect(req.headers().authorization).toMatch(/^Bearer fixture-(only|refreshed)$/)
    if (state.expired) return json({ code: 'AUTH_REQUIRED' }, 401)
    if (p === '/auth/logout') {
      expect(req.headers()['x-bidpatch-client']).toBe('web')
      state.loggedOut = true
      state.signedIn = false
      return done()
    }
    if (p === '/users/me') return json({ user })
    if (p === '/tracked-notice-imports/imp')
      return json({
        importId: 'imp',
        status: 'COMPLETED',
        items: [
          { outcome: 'TRACKED', noticeNumber: 'R26TEST', trackedNoticeId: 'tr' },
          { outcome: 'SKIPPED_ENDED', noticeNumber: 'R26END' },
        ],
      })
    if (p === '/tracked-notices') return list(state.removed ? [] : [tracked])
    if (p === '/tracked-notices/tr' && req.method() === 'DELETE') {
      state.removed = true
      return done()
    }
    if (p === '/tracked-notices/tr') return json(tracked)
    if (p === '/tracked-notices/tr/versions') return list([version, old])
    if (p === '/tracked-notices/tr/checklist')
      return json({
        noticeVersionId: id,
        status: 'READY',
        checklist: { id: 'cl', noticeVersionId: id, items: [checklist] },
      })
    if (p === '/tracked-notices/tr/documents' && req.method() === 'POST') {
      const key = req.headers()['idempotency-key']
      expect(key).toBeTruthy()
      state.posted.push(key)
      expect(req.headers()['content-type']).toContain('multipart/form-data; boundary=')
      expect(req.postDataBuffer().toString()).toContain('name="file"')
      if (state.retries++ === 0) return json({}, 503)
      const document = {
        id: 'doc',
        fileName: 'proof.pdf',
        uploadedAt: at,
        sizeBytes: 123,
        mediaType: 'application/pdf',
        replacesDocumentId: null,
      }
      state.docs = [document]
      return json({ document }, 201)
    }
    if (p === '/tracked-notices/tr/documents') return list(state.docs)
    if (p === '/tracked-notices/tr/documents/doc' && req.method() === 'DELETE') {
      state.docs = []
      return done()
    }
    if (
      p === '/tracked-notices/tr/versions/nv2/attachments/att/download' ||
      p === '/tracked-notices/tr/documents/doc/download'
    ) {
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: 'fixture file' })
    }
    if (p === '/tracked-notices/tr/review-results') {
      const history = [{ reviewId: 'rev', status: 'READY', createdAt: at }]
      const specific = url.searchParams.get('reviewId') === 'rev'
      const status = specific
        ? 'READY'
        : !state.docs.length
          ? 'NO_UPLOADS'
          : state.poll++ === 0
            ? 'RUNNING'
            : 'READY'
      return json({
        noticeVersionId: id,
        status,
        history,
        nextCursor: null,
        result:
          status === 'READY'
            ? {
                id: 'rev',
                noticeVersionId: id,
                checklistId: 'cl',
                completedAt: at,
                documentIds: ['doc'],
                items: [
                  {
                    checklistItemId: 'cli',
                    status: 'SATISFIED',
                    reason: '검토한 서류에 근거가 있습니다.',
                    nextAction: '확인 완료',
                    noticeEvidence: [evidence],
                    documentEvidence: [
                      { documentId: 'doc', location: '1쪽', excerpt: '검증용 실적 두 건' },
                    ],
                  },
                ],
              }
            : null,
      })
    }
    if (p === '/tracked-notices/tr/changes')
      return list(
        past
          ? []
          : [
              {
                changeId: 'chg',
                fromVersionId: 'nv1',
                toVersionId: 'nv2',
                comparisonStatus: 'READY',
                detectedAt: at,
                changes: [
                  {
                    category: 'GENERAL',
                    kind: 'UPDATED',
                    summary: '공고 기관 변경',
                    beforeEvidence: [],
                    afterEvidence: [],
                    checklistItemIds: { before: [], after: [] },
                  },
                ],
              },
            ],
      )
    if (p === '/tracked-notices/tr/submission-statuses/PROPOSAL') {
      expect(req.method()).toBe('PUT')
      expect(req.postDataJSON()).toEqual({ noticeVersionId: 'nv2', markedSubmitted: !state.marked })
      state.marked = !state.marked
    }
    if (p.startsWith('/tracked-notices/tr/submission-statuses')) {
      const item = {
        unitCode: 'PROPOSAL',
        label: '제안서',
        markedSubmitted: !past && state.marked,
        markedAt: !past && state.marked ? at : null,
      }
      return json({
        noticeVersionId: id,
        officialRevision: past ? '000' : '001',
        checklistStatus: 'READY',
        items: [item],
        item,
      })
    }
    throw new Error(req.method() + ' ' + p)
  })
  return state
}
async function signIn(page) {
  await page.getByLabel('이메일').fill(user.email)
  await page.getByLabel('비밀번호').fill('test-abc')
  await btn(page, '로그인').click()
}
test('인증, 업로드 재시도, 검토 갱신과 이력, 차수별 제출 표시 및 삭제', async ({ page }) => {
  const state = await mock(page)
  await page.goto('./#/detail?id=tr')
  await btn(page, '회원가입').click()
  await page.getByLabel('이름').fill(user.name)
  await page.getByLabel('이메일').fill(user.email)
  await expect(page.getByText('비밀번호는 8자 이상 128자 이하로 입력해 주세요.')).toBeVisible()
  await page.getByLabel('비밀번호').fill('test-ab')
  await btn(page, '회원가입').click()
  await expect(page.getByRole('alert')).toHaveText('비밀번호를 8자 이상 128자 이하로 입력해 주세요.')
  expect(state.signupRequests).toBe(0)
  await page.getByLabel('비밀번호').fill('test-abc')
  await btn(page, '회원가입').click()
  await expect(page.getByRole('status')).toContainText('가입했어요')
  expect(state.signupRequests).toBe(1)
  await signIn(page)
  await expect(page.getByText('검토할 서류가 없어요')).toBeVisible()
  await expect(page.getByText('전자우편')).toBeVisible()
  await expect(page.getByRole('link', { name: '공고 원문' })).toHaveAttribute('href', version.sourceUrl)
  await page.getByText(/공고 첨부파일 1개/).click()
  const attachment = page.waitForEvent('download')
  await btn(page, '다운로드').click()
  expect((await attachment).suggestedFilename()).toBe('요청서.pdf')
  await tab(page, /제출 표시/).click()
  await btn(page, '제안서 제출 완료로 직접 표시').click()
  await expect(btn(page, '제안서 제출 완료 표시 해제')).toBeEnabled()
  await page.getByLabel('공고 버전').selectOption('nv1')
  await expect(page.getByText('이전 용역', { exact: true })).toBeVisible()
  await expect(btn(page, '제안서 제출 완료로 직접 표시')).toBeDisabled()
  await btn(page, '최신 기록 보기').click()
  await expect(btn(page, '제안서 제출 완료 표시 해제')).toBeEnabled()
  await tab(page, /검토 서류/).click()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'proof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('fixture') })
  await btn(page, '추가하고 재검토').click()
  await btn(page, '같은 요청 다시 시도').click()
  await expect(page.getByText('서류를 검토하고 있어요')).toBeVisible()
  expect(state.posted).toHaveLength(2)
  expect(state.posted[0]).toBe(state.posted[1])
  const upload = page.waitForEvent('download')
  await btn(page, 'proof.pdf 다운로드').click()
  expect((await upload).suggestedFilename()).toBe('proof.pdf')
  await tab(page, /체크리스트/).click()
  await expect(page.getByText('검토한 서류에 근거가 있습니다.')).toBeVisible({ timeout: 10000 })
  await tab(page, /검토 서류/).click()
  await btn(page, 'proof.pdf 삭제').click()
  await btn(page, '삭제 확인').click()
  await expect(page.getByText('검토할 서류가 없어요')).toBeVisible()
  await page.getByLabel('검토 이력').selectOption('rev')
  await expect(btn(page, '최신 기록 보기')).toBeVisible()
  await expect(btn(page, '추적 해제')).toHaveCount(0)
  await btn(page, '최신 기록 보기').click()
  await btn(page, '추적 해제').click()
  await btn(page, '추적 해제 확인').click()
  await expect(page).toHaveURL(/#\/notices$/)
  expect(state.removed).toBeTruthy()
  await btn(page, '내 계정').click()
  await btn(page, '로그아웃').click()
  await expect(btn(page, '로그인')).toBeVisible()
  await expect.poll(() => state.loggedOut).toBeTruthy()
})
test('확장 프로그램 가져오기 결과와 세션 만료', async ({ page }) => {
  const state = await mock(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/notices?importId=imp')
  await signIn(page)
  await expect(page.getByText('종료로 제외')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  state.expired = true
  state.rejectRefresh = true
  await btn(page, '새로고침').click()
  await expect(page.getByText(/로그인이 만료되었습니다/)).toBeVisible()
  await expect(page.getByText('검증용 용역')).toHaveCount(0)
})


test('만료 토큰을 갱신하고 새로고침 후에 로그인 세션을 복원한다', async ({ page }) => {
  const state = await mock(page)
  await page.goto('./#/notices')
  await signIn(page)
  await expect(page.getByText('검증용 용역')).toBeVisible()
  state.expired = true
  await btn(page, '새로고침').click()
  await expect.poll(() => state.refreshes).toBe(1)
  await expect(page.getByText('검증용 용역')).toBeVisible()

  await page.reload()
  await expect(page.getByText('검증용 용역')).toBeVisible()
  await expect(btn(page, '로그인')).toHaveCount(0)
  expect(state.refreshes).toBe(2)

  state.expired = true
  await btn(page, '내 계정').click()
  await btn(page, '로그아웃').click()
  await expect(btn(page, '로그인')).toBeVisible()
  expect(state.refreshes).toBe(3)
  expect(state.loggedOut).toBe(true)

  await page.reload()
  await expect(btn(page, '로그인')).toBeVisible()
  await expect(page.getByText('검증용 용역')).toHaveCount(0)
})
