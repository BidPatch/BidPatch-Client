import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { reminderEmail } from '../tests/emailFixture.mjs'
const btn = (page, name) => page.getByRole('button', { name, exact: true })
const tab = (page, name) => page.getByRole('tab', { name })
const panel = (page) => page.locator('#notice-registration')
const panelContent = (page) => panel(page).locator('#notice-registration-content')
const panelToggle = (page) => btn(panel(page), '나라장터 공고번호로 등록')
const numberInput = (page) => panel(page).getByLabel('입찰공고번호', { exact: true })
const noticeList = (page) => page.getByRole('region', { name: '추적 중인 공고' })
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
  noticeNumber: 'R26BK01503660',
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
    codeRequests: 0,
    codeAttempts: 0,
    rejectRefresh: false,
    refreshes: 0,
    posted: [],
    marked: false,
    docs: [],
    retries: 0,
    removed: false,
    loggedOut: false,
    poll: 0,
    reviewStarts: 0,
    reviewStarted: false,
    account: user,
    registrations: [],
    lookups: [],
    listReads: 0,
    notice: structuredClone(tracked),
    unavailable: [],
    // Each test can pause a job or simulate a failed response independently.
    result: null,
    loseReceipt: false,
    listError: false,
    notifications: [],
    preferenceCalls: [],
    failPreference: false,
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
    if (p === '/auth/email-verifications') {
      state.codeRequests++
      expect(req.postDataJSON()).toEqual({ email: user.email })
      if (state.codeRequests === 1) return json({ code: 'MAIL_DELIVERY_FAILED' }, 503)
      const now = Date.now()
      return json(
        {
          email: user.email,
          expiresAt: new Date(now + 600000).toISOString(),
          resendAvailableAt: new Date(now + 60000).toISOString(),
        },
        202,
      )
    }
    if (p === '/auth/email-verifications/verify') {
      const body = req.postDataJSON()
      expect(body.email).toBe(user.email)
      if (body.code !== '012345') {
        state.codeAttempts++
        return json({ code: 'EMAIL_VERIFICATION_CODE_MISMATCH', remainingAttempts: 5 - state.codeAttempts }, 400)
      }
      return json({ email: user.email, verificationToken: 'verified-token', expiresAt: new Date(Date.now() + 1800000).toISOString() })
    }
    if (p === '/auth/signup') {
      state.signupRequests++
      expect(req.postDataJSON()).toEqual({
        name: user.name,
        email: user.email,
        password: 'test-abc',
        verificationToken: 'verified-token',
      })
      return json({ user: { ...user, emailVerifiedAt: at } }, 201)
    }
    if (p === '/auth/login') {
      expect(req.postDataJSON()).toEqual({ email: user.email, password: 'test-abc' })
      expect(req.headers()['x-bidpatch-client']).toBe('web')
      state.signedIn = true
      return route.fulfill({
        headers: { 'Set-Cookie': 'refresh=fixture; Path=/api/v1; HttpOnly; SameSite=Strict' },
        json: {
          accessToken: 'fixture-only',
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        },
      })
    }
    if (p === '/auth/refresh') {
      expect(req.headers()['x-bidpatch-client']).toBe('web')
      expect(req.postData()).toBeNull()
      expect(req.headers().authorization).toBeUndefined()
      if (state.signedIn) expect(await req.headerValue('cookie')).toContain('refresh=fixture')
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
      return route.fulfill({
        status: 204,
        headers: { 'Set-Cookie': 'refresh=; Path=/api/v1; HttpOnly; Max-Age=0' },
      })
    }
    if (p === '/users/me') return json({ user: state.account })
    if (p === '/users/me/notification-preferences') {
      expect(req.method()).toBe('PATCH')
      const { emailNotificationsEnabled } = req.postDataJSON()
      if (state.failPreference) return json({ code: 'INTERNAL_ERROR' }, 500)
      state.account = { ...state.account, emailNotificationsEnabled }
      state.preferenceCalls.push(emailNotificationsEnabled)
      return json({ user: state.account })
    }
    if (p === '/notifications/unread-count') {
      const unreadCount = state.notifications.filter((n) => !n.read).length
      const latestNotificationId = state.notifications[0]?.id ?? null
      return json({ unreadCount, latestNotificationId })
    }
    if (p === '/notifications/read-all') {
      expect(req.method()).toBe('POST')
      const readAt = '2026-12-18T06:10:00Z'
      let updatedCount = 0
      for (const item of state.notifications) {
        if (!item.read) {
          item.read = true
          item.readAt = readAt
          updatedCount++
        }
      }
      return json({ updatedCount, readAt })
    }
    if (p.startsWith('/notifications/') && p.endsWith('/read')) {
      expect(req.method()).toBe('PATCH')
      const notifId = p.split('/')[2]
      const target = state.notifications.find((n) => n.id === notifId)
      if (!target) return json({ code: 'RESOURCE_NOT_FOUND' }, 404)
      if (!target.read) {
        target.read = true
        target.readAt = '2026-12-18T06:05:00Z'
      }
      return json(target)
    }
    if (p === '/notifications') {
      const unreadOnly = url.searchParams.get('unreadOnly') === 'true'
      const unreadCount = state.notifications.filter((n) => !n.read).length
      const rows = unreadOnly ? state.notifications.filter((n) => !n.read) : state.notifications
      const offset = Number(url.searchParams.get('cursor'))
      const limit = Number(url.searchParams.get('limit'))
      expect(limit).toBe(25)
      const items = rows.slice(offset, offset + limit)
      const nextCursor = offset + limit < rows.length ? String(offset + limit) : null
      return json({ items, unreadCount, nextCursor })
    }
    if (p === '/tracked-notice-imports') {
      expect(req.method()).toBe('POST')
      expect(await req.headerValue('cookie')).toBeNull()
      expect(req.headers()['content-type']).toContain('application/json')
      const key = req.headers()['idempotency-key']
      expect(key).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i)
      const body = req.postDataJSON()
      state.registrations.push({ key, body })
      const index = state.registrations.findIndex((attempt) => attempt.key === key)
      if (state.loseReceipt) {
        state.loseReceipt = false
        return route.abort('connectionreset')
      }
      return json({ importId: 'job-' + index, status: 'QUEUED' }, 202)
    }
    if (p.startsWith('/tracked-notice-imports/')) {
      expect(req.method()).toBe('GET')
      const importId = p.split('/').at(-1)
      state.lookups.push(importId)
      if (importId === 'imp')
        return json({
          importId,
          status: 'PARTIAL_FAILED',
          items: [
            { outcome: 'TRACKED', noticeNumber: tracked.noticeNumber, trackedNoticeId: 'tr' },
            { outcome: 'SKIPPED_ENDED', noticeNumber: 'R26END', reasonCode: 'BID_ENDED' },
            { outcome: 'FAILED', noticeNumber: 'R26ERR', reasonCode: 'G2B_TIMEOUT' },
          ],
          failure: { code: 'G2B_TIMEOUT', retryable: true },
        })
      if (typeof state.result === 'number') return json({}, state.result)
      if (state.result) return json({ importId, ...state.result })
      const outcome = state.removed ? 'TRACKED' : 'ALREADY_TRACKED'
      state.removed = false
      const revision = state.notice.latestVersion.officialRevision
      return json({
        importId,
        status: 'COMPLETED',
        items: [{
          outcome,
          noticeNumber: state.notice.noticeNumber,
          trackedNoticeId: 'tr',
          confirmedRevision: revision,
          collectedRevision: revision,
        }],
      })
    }
    if (p === '/tracked-notices') {
      state.listReads++
      if (state.listError) return json({}, 503)
      return list(state.removed ? [] : [state.notice])
    }
    if (p === '/tracked-notices/tr' && req.method() === 'DELETE') {
      state.removed = true
      return done()
    }
    if (p === '/tracked-notices/tr') return json(state.notice)
    if (state.unavailable.some((resource) => p === '/tracked-notices/tr/' + resource)) {
      return json({ code: 'RESOURCE_NOT_FOUND' }, 404)
    }
    if (p === '/tracked-notices/tr/versions') return list([state.notice.latestVersion, old])
    if (p === '/tracked-notices/tr/checklist')
      return json({
        noticeVersionId: id,
        status: 'READY',
        checklist: {
          id: 'cl',
          noticeVersionId: id,
          items: [{ ...checklist, previousItemId: !past && state.compare ? 'cli' : null }],
        },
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
      state.reviewStarted = false
      state.poll = 0
      return done()
    }
    if (
      p === '/tracked-notices/tr/versions/nv2/attachments/att/download' ||
      p === '/tracked-notices/tr/documents/doc/download'
    ) {
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: state.pdf ?? 'fixture file' })
    }
    if (p === '/tracked-notices/tr/review-results' && req.method() === 'POST') {
      expect(state.docs.length).toBeGreaterThan(0)
      state.reviewStarts++
      state.reviewStarted = true
      return json({ reviewId: 'rev', noticeVersionId: 'nv2', checklistId: 'cl', status: 'QUEUED' }, 202)
    }
    if (p === '/tracked-notices/tr/review-results') {
      const history = [{ reviewId: 'rev', status: 'READY', createdAt: at }]
      const specific = url.searchParams.get('reviewId') === 'rev'
      const status = specific
        ? 'READY'
        : !state.docs.length
          ? 'NO_UPLOADS'
          : !state.reviewStarted
            ? 'NOT_REQUESTED'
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
                    status: !past && state.compare ? 'NEEDS_UPDATE' : 'SATISFIED',
                    reason: !past && state.compare ? '실적 1건을 더 확인해야 합니다.' : '검토한 서류에 근거가 있습니다.',
                    nextAction: !past && state.compare ? '실적증명서 1건 추가' : '확인 완료',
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
      expect(url.searchParams.get('requireLatest')).toBe('true')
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
        officialRevision: past ? '000' : state.notice.latestVersion.officialRevision,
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

test('대시보드를 열어 둔 동안 공고 목록을 재조회하지 않고 새로고침으로 갱신한다', async ({ page }) => {
  await page.clock.install()
  const state = await mock(page)
  await page.goto('./#/home?calendarDay=2026-12-12')
  await signIn(page)
  const details = page.locator('#day-details')
  await expect(details).toContainText('검증용 용역')
  const reads = state.listReads
  state.notice.latestVersion.title = '정정된 용역'
  await page.clock.fastForward(125_000)
  await expect(details).toContainText('검증용 용역')
  expect(state.listReads).toBe(reads)
  await btn(page, '새로고침').click()
  await expect(details).toContainText('정정된 용역')
  expect(state.listReads).toBe(reads + 1)
  expect(state.reviewStarts).toBe(0)
})

test('상세 조회 실패 시 잔여 용량을 숨기고 복구 후 300 MiB 서류의 교체만 허용한다', async ({ page }) => {
  const state = await mock(page)
  state.docs = [{ id: 'doc', fileName: 'proof.pdf', sizeBytes: 300 * 1024 * 1024, uploadedAt: at, isCurrent: true }]
  await page.route('**/tracked-notices/tr', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
  await page.goto('./#/detail?id=tr&tab=documents')
  await signIn(page)
  const input = page.locator('input[type=file]')
  await expect(page.getByText('사용 용량 확인 불가')).toBeVisible()
  await expect(page.getByText(/남은 용량/)).toHaveCount(0)
  await expect(page.getByText('아직 추가한 서류가 없어요')).toHaveCount(0)
  await expect(input).toBeDisabled()
  await btn(page, '서류 목록 다시 조회').click()
  await expect(page.getByText('남은 용량 0 B')).toBeVisible()
  const file = { name: 'new.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') }
  await input.setInputFiles(file)
  await expect(page.getByText(/공고별 서류 용량은 총 300 MiB/)).toBeVisible()
  await expect(btn(page, '서류 추가')).toBeDisabled()
  const chooser = page.waitForEvent('filechooser')
  await btn(page, '교체').click()
  await (await chooser).setFiles(file)
  await expect(page.getByText('교체할 서류 300 MiB 제외')).toBeVisible()
  await expect(btn(page, '서류 교체')).toBeEnabled()
  expect(state.posted).toHaveLength(0)
})

test('서류만 조회 실패하면 추가·검토를 막고 실제 빈 목록을 받았을 때 용량을 복구한다', async ({ page }) => {
  const state = await mock(page)
  state.unavailable = ['documents']
  state.docs = [{ id: 'doc', fileName: 'proof.pdf', sizeBytes: 12, uploadedAt: at, isCurrent: true }]
  await page.goto('./#/detail?id=tr&tab=documents')
  await signIn(page)
  await expect(page.getByText('사용 용량 확인 불가')).toBeVisible()
  await expect(btn(page, '서류 검토 실행')).toHaveCount(0)
  await expect(page.locator('input[type=file]')).toBeDisabled()
  state.unavailable = []
  state.docs = []
  await btn(page, '서류 목록 다시 조회').click()
  await expect(page.getByText('남은 용량 300 MiB')).toBeVisible()
  await expect(btn(page, '첫 서류 추가하기')).toBeEnabled()
  expect(state.reviewStarts).toBe(0)
})

test('탭 복귀 시 한 번만 갱신하고 같은 공식 차수의 내부 버전 변화를 표시한다', async ({ page }) => {
  const state = await mock(page)
  await page.goto('./#/home?calendarDay=2026-12-12')
  await signIn(page)
  const details = page.locator('#day-details')
  await expect(details).toContainText('000차 → 001차')
  const reads = state.listReads
  state.notice.latestVersion.officialRevision = '000'
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  await expect(details).toContainText('000차 내 변경 · V1 → V2')
  expect(state.listReads).toBe(reads + 1)
  expect(state.reviewStarts).toBe(0)
})

test('정정 직후 서버가 늦게 예약한 재검토를 새 검토 요청 없이 따라간다', async ({ page }) => {
  const state = await mock(page)
  state.docs = [{ id: 'doc', fileName: 'proof.pdf', sizeBytes: 123, uploadedAt: at, isCurrent: true }]
  await page.goto('./#/home?calendarDay=2026-12-12')
  await signIn(page)
  const bar = page.getByRole('region', { name: '미처리 업무' })
  await expect(bar).toContainText('서류 검토 실행 전 1건')
  state.reviewStarted = true
  await expect(bar).toContainText('수집·검토 중 1건', { timeout: 10000 })
  await expect(bar).toContainText('현재 미처리 업무가 없습니다.', { timeout: 10000 })
  expect(state.reviewStarts).toBe(0)
})

test('검토 조회 실패 중에도 마감을 표시하고 날짜 이동 시 서버를 다시 호출하지 않는다', async ({ page }) => {
  const state = await mock(page)
  state.unavailable = ['review-results']
  await page.goto('./#/home?calendarDay=2030-12-17')
  await signIn(page)
  const details = page.locator('#day-details')
  await expect(details).toContainText('실적 요건')
  await expect(details).toContainText('17:00')
  await expect(page.getByRole('region', { name: '미처리 업무' })).toContainText('검토 결과 조회 불가')
  const reads = state.listReads
  await page.getByRole('button', { name: /12월 20일 .*일정 1건/ }).click()
  await expect(details).toContainText('18:00')
  expect(state.listReads).toBe(reads)
  state.unavailable = []
  await btn(page, '새로고침').click()
  await expect(page.getByText(/검토 결과 조회 불가/)).toHaveCount(0)
})
test('인증, 업로드 재시도, 검토 갱신과 이력, 차수별 제출 표시 및 삭제', async ({ page }) => {
  const state = await mock(page)
  await page.goto('./#/detail?id=tr')
  await btn(page, '회원가입').click()
  await page.getByLabel('이름').fill(user.name)
  await page.getByLabel('이메일').fill(user.email)
  await expect(page.getByText('비밀번호는 8자 이상 128자 이하로 입력해 주세요.')).toBeVisible()
  await page.getByLabel('비밀번호').fill('test-abc')
  await btn(page, '회원가입').click()
  await expect(page.getByRole('alert')).toHaveText('이메일 인증을 완료해 주세요.')
  await btn(page, '인증코드 받기').click()
  await expect(page.getByRole('alert')).toHaveText('인증 메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.')
  await btn(page, '인증코드 받기').click()
  await expect(page.getByText(/인증코드를 보냈어요.*남은 시간 (10:00|9:5\d)/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^재발송 \d+초$/ })).toBeDisabled()
  await page.getByLabel('인증코드').fill('999999')
  await page.getByLabel('인증코드').press('Enter')
  await expect(page.getByRole('alert')).toHaveText('인증코드가 일치하지 않습니다. 남은 입력 횟수 4회')
  await page.getByLabel('인증코드').fill('012345')
  await btn(page, '확인').click()
  await expect(page.getByText('이메일 인증 완료')).toBeVisible()
  await expect(page.getByLabel('인증코드')).toHaveCount(0)
  expect(state.codeRequests).toBe(2)
  expect(state.signupRequests).toBe(0)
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
    .setInputFiles({ name: 'proof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 fixture') })
  await btn(page, '서류 추가').click()
  await btn(page, '같은 요청 다시 시도').click()
  await expect(page.getByText('서류 검토를 시작할 수 있어요')).toBeVisible()
  expect(state.posted).toHaveLength(2)
  expect(state.posted[0]).toBe(state.posted[1])
  await btn(page, '서류 검토 실행').click()
  await expect(page.getByText('서류를 검토하고 있어요')).toBeVisible()
  expect(state.reviewStarts).toBe(1)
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
test('과거 여러 건 접수 링크는 읽기만 하고 세션이 만료되면 숨긴다', async ({ page }) => {
  const state = await mock(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/notices?importId=imp')
  await signIn(page)
  await expect(panel(page)).toContainText('마감되었거나 취소된 공고라 등록하지 않았어요.')
  await expect(panel(page)).toContainText('일부 공고를 등록하지 못했어요.')
  await expect(btn(panel(page), '번호로 등록')).toHaveCount(1)
  await expect(page.getByText('R26ERR')).toBeVisible()
  const toggle = btn(panel(page), '공고 등록 결과')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panelContent(page)).toBeHidden()
  await toggle.click()
  await expect(page.getByText('R26ERR')).toBeVisible()
  await expect(page).toHaveURL(/importId=imp$/)
  await expect(page.getByLabel('가져오기 ID')).toHaveCount(0)
  await expect(numberInput(page)).toHaveCount(0)
  expect(state.lookups).toEqual(['imp'])
  expect(state.registrations).toHaveLength(0)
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

async function openRegistration(page, options = {}) {
  const state = await mock(page)
  Object.assign(state, options)
  await page.goto('./#/notices?filter=import')
  await signIn(page)
  await expect(panelToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(numberInput(page)).toBeVisible()
  return state
}

async function register(page, value = tracked.noticeNumber) {
  await numberInput(page).fill(value)
  await btn(panel(page), '등록하기').click()
}

test('모바일 빈 목록에서 한 건을 등록하고 일부 API가 없어도 상세 체크리스트를 확인한다', async ({ page }) => {
  const state = await mock(page)
  state.removed = true
  state.unavailable = ['review-results', 'changes', 'submission-statuses']
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/notices')
  await signIn(page)
  const guide = panel(page)
  await expect(panelToggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(panelContent(page)).toBeVisible()
  await expect(btn(noticeList(page), '공고 등록하기')).toHaveCount(0)
  await expect(btn(guide, '공고 등록 닫기')).toHaveCount(0)
  const link = guide.getByRole('link', { name: /나라장터 열기/ })
  await expect(link).toHaveAttribute('href', 'https://www.g2b.go.kr/')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(guide.getByRole('alert')).toHaveCount(0)
  for (const invalid of ['', 'R26BK01503660 R26BK01503661', 'https://www.g2b.go.kr/']) {
    await register(page, invalid)
    await expect(guide.getByRole('alert')).toBeVisible()
    await expect(numberInput(page)).toBeFocused()
  }
  await numberInput(page).fill('')
  await numberInput(page).evaluate((input) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'R26BK01503660\nR26BK01503661')
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(numberInput(page)).toHaveValue(/R26BK01503660\s+R26BK01503661/)
  await numberInput(page).press('Enter')
  await expect(guide.getByRole('alert')).toBeVisible()
  await numberInput(page).fill('  r26bk01503660-001  ')
  await expect(guide).toContainText('입력한 차수 001')
  expect(state.registrations).toHaveLength(0)
  await numberInput(page).press('Enter')
  await expect(guide).toContainText('내 공고에 등록했어요.')
  expect(state.registrations).toHaveLength(1)
  expect(state.registrations[0].body).toEqual({
    candidates: [{ noticeNumber: tracked.noticeNumber, officialRevision: '001' }],
  })
  expect(state.lookups).toEqual(['job-0'])
  await expect(noticeList(page)).toContainText('공식 차수 001')
  await expect(noticeList(page).locator('tr[data-registered=true]')).toContainText(version.title)
  await expect(noticeList(page).getByText(version.title)).toHaveCount(1)
  expect(state.listReads).toBe(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await btn(guide, '상세 보기').click()
  await expect(page).toHaveURL(/#\/detail\?.*id=tr(?:&|$)/)
  await expect(page.getByText('검토할 서류가 없어요')).toBeVisible()
  await expect(page.getByText('전자우편')).toBeVisible()
})

test('등록 영역을 접고 펼쳐도 입력·필터·검색·정렬과 진행 중인 작업을 유지한다', async ({ page }) => {
  const state = await mock(page)
  state.result = { status: 'RUNNING', items: null }
  await page.goto('./#/notices')
  await signIn(page)
  await expect(noticeList(page).getByText(version.title)).toBeVisible()
  const toggle = panelToggle(page)
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-controls', 'notice-registration-content')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panelContent(page)).toBeHidden()
  await expect(btn(noticeList(page), '공고 등록하기')).toHaveCount(0)
  const search = page.getByLabel('목록 검색')
  const sort = page.getByLabel('목록 정렬')
  const ended = page.getByRole('group', { name: '목록 필터' }).getByRole('button', { name: /^종료/ })
  await search.fill('없는 사업')
  await sort.selectOption('name')
  await ended.click()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle).toBeFocused()
  await expect(numberInput(page)).toBeVisible()
  await btn(page, '내 계정').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(panelContent(page)).toBeVisible()
  await numberInput(page).press('Escape')
  await expect(panelContent(page)).toBeHidden()
  await expect(toggle).toBeFocused()
  await toggle.press('Enter')
  await numberInput(page).fill(tracked.noticeNumber)
  await toggle.press('Space')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panelContent(page)).toBeHidden()
  await expect(toggle).toBeFocused()
  await toggle.press('Space')
  await expect(panelContent(page)).toBeVisible()
  await expect(numberInput(page)).toHaveValue(tracked.noticeNumber)
  expect(state.registrations).toHaveLength(0)
  await btn(panel(page), '등록하기').dblclick()
  await expect.poll(() => state.lookups.length).toBe(1)
  expect(state.listReads).toBe(1)
  await toggle.click()
  await expect(panelContent(page)).toBeHidden()
  await expect(toggle).toBeVisible()
  state.result = null
  await expect.poll(() => state.lookups.length, { timeout: 10000 }).toBeGreaterThan(1)
  await toggle.click()
  await expect(panelContent(page)).toBeVisible()
  await expect(panelContent(page)).toContainText('이미 추적 중인 공고예요.')
  await expect(search).toHaveValue('없는 사업')
  await expect(sort).toHaveValue('name')
  await expect(ended).toHaveAttribute('aria-pressed', 'true')
  await expect(noticeList(page).getByText(version.title)).toHaveCount(0)
  expect(state.registrations).toHaveLength(1)
  expect(state.registrations[0].body).toEqual({ candidates: [{ noticeNumber: tracked.noticeNumber }] })
  await btn(panel(page), '상세 보기').click()
  await expect(page.getByText('검토할 서류가 없어요')).toBeVisible()
})

test('접수 응답이 유실되면 새로고침 후에도 사용자 확인으로 같은 키와 본문만 재전송한다', async ({ page }) => {
  const state = await openRegistration(page, { loseReceipt: true })
  await register(page, 'custom-2026-007')
  const replay = btn(panel(page), '접수 다시 확인')
  await expect(replay).toBeVisible()
  await page.reload()
  await expect(replay).toBeVisible()
  expect(state.registrations).toHaveLength(1)
  expect(state.lookups).toEqual([])
  expect(state.registrations[0].body).toEqual({ candidates: [{ noticeNumber: 'CUSTOM-2026-007' }] })
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toMatch(/fixture-(only|refreshed)/)
  state.result = {
    status: 'COMPLETED',
    items: [{ noticeNumber: 'CUSTOM-2026-007', outcome: 'UNVERIFIED', reasonCode: 'NOTICE_NOT_FOUND' }],
  }
  await replay.click()
  await expect(panel(page)).toContainText('해당 번호의 공고를 찾지 못했어요.')
  await expect(btn(panel(page), '상세 보기')).toHaveCount(0)
  expect(state.registrations).toHaveLength(2)
  expect(state.registrations[1]).toEqual(state.registrations[0])
  expect(state.lookups).toEqual(['job-0'])
})

test('접수 ID가 있으면 새로고침과 결과 조회 실패 복구에서 GET만 재개한다', async ({ page }) => {
  const state = await openRegistration(page, { removed: true, result: 503 })
  await register(page)
  const check = btn(panel(page), '상태 다시 확인')
  await expect(check).toBeVisible()
  state.result = {
    status: 'COMPLETED',
    items: [{ noticeNumber: 'OTHER', outcome: 'TRACKED', trackedNoticeId: 'tr' }],
  }
  await page.reload()
  await expect.poll(() => state.lookups.length).toBe(2)
  await expect(check).toBeVisible()
  await expect(btn(panel(page), '상세 보기')).toHaveCount(0)
  state.result = {
    status: 'COMPLETED',
    items: [{ noticeNumber: tracked.noticeNumber, outcome: 'SKIPPED_ENDED', reasonCode: 'BID_ENDED' }],
  }
  await check.click()
  await expect(panel(page)).toContainText('마감되었거나 취소된 공고라 등록하지 않았어요.')
  expect(state.lookups).toEqual(['job-0', 'job-0', 'job-0'])
  expect(state.registrations).toHaveLength(1)
  expect(state.listReads).toBe(2)
})

test('최신 차수 수집 실패 시 마지막 원문은 유지하고 새 키로 다시 수집한다', async ({ page }) => {
  const notice = structuredClone(tracked)
  notice.latestVersion.officialRevision = '002'
  const state = await openRegistration(page, { notice })
  notice.collectionStatus = 'FAILED'
  state.result = {
    status: 'FAILED',
    failure: { code: 'G2B_TIMEOUT', retryable: true },
    items: [{
      noticeNumber: tracked.noticeNumber,
      outcome: 'FAILED',
      trackedNoticeId: 'tr',
      reasonCode: 'G2B_TIMEOUT',
      confirmedRevision: '003',
      collectedRevision: '002',
    }],
  }
  await register(page)
  await expect(panel(page)).toContainText('003차 확인 · 002차 원문 보관 중')
  await expect(noticeList(page)).toContainText('마지막 수집 차수 002')
  state.result = null
  notice.collectionStatus = 'READY'
  notice.latestVersion.officialRevision = '003'
  await btn(panel(page), '원문 다시 수집').click()
  await expect(noticeList(page)).toContainText('공식 차수 003')
  await expect(noticeList(page).getByText(version.title)).toHaveCount(1)
  const [first, retry] = state.registrations
  expect(retry.key).not.toBe(first.key)
  expect(retry.body).toEqual(first.body)
  expect(state.lookups).toEqual(['job-0', 'job-1'])
})

test('등록이 끝난 뒤 목록만 실패하면 재접수 없이 목록만 갱신한다', async ({ page }) => {
  const state = await openRegistration(page, { removed: true })
  state.listError = true
  await register(page)
  const refresh = btn(panel(page), '목록 다시 불러오기')
  await expect(refresh).toBeVisible()
  await expect(btn(panel(page), '등록하기')).toBeDisabled()
  state.listError = false
  await refresh.click()
  await expect(noticeList(page).getByText(version.title)).toBeVisible()
  expect(state.registrations).toHaveLength(1)
  expect(state.lookups).toEqual(['job-0'])
  expect(state.listReads).toBe(3)
})

test('명시적 로그아웃 후 다른 계정에서 이전 접수를 복원하지 않는다', async ({ page }) => {
  const state = await openRegistration(page, { removed: true, result: 503 })
  await register(page)
  await expect(btn(panel(page), '상태 다시 확인')).toBeVisible()
  await btn(page, '내 계정').click()
  await btn(page, '로그아웃').click()
  await expect(btn(page, '로그인')).toBeVisible()
  state.account = { ...user, id: 'another-user' }
  await signIn(page)
  await expect(numberInput(page)).toHaveValue('')
  await expect(btn(panel(page), '상태 다시 확인')).toHaveCount(0)
  expect(state.registrations).toHaveLength(1)
  expect(state.lookups).toEqual(['job-0'])
})

test('조달청 인증 설정 오류는 접수 성공이나 재시도 가능한 실패로 표시하지 않는다', async ({ page }) => {
  const state = await openRegistration(page, {
    removed: true,
    result: {
      status: 'FAILED',
      failure: { code: 'AUTHENTICATION_FAILED', retryable: false },
      items: [{
        noticeNumber: tracked.noticeNumber,
        outcome: 'FAILED',
        reasonCode: 'AUTHENTICATION_FAILED',
      }],
    },
  })
  await register(page)
  await expect(panel(page)).toContainText('나라장터 연동 설정을 확인해야 해요.')
  await expect(btn(panel(page), '다시 등록 시도')).toHaveCount(0)
  await expect(btn(panel(page), '상세 보기')).toHaveCount(0)
  expect(state.registrations).toHaveLength(1)
  expect(state.listReads).toBe(1)
})

test('서버 인앱 알림 뱃지·안 읽은 알림 필터·클릭 이동·모두 읽음 처리가 동작한다', async ({ page }) => {
  const state = await mock(page)
  state.notifications = [
    {
      id: 'ntf-2',
      type: 'REVISION_READY',
      title: '정정공고(001)가 반영되었습니다',
      body: '검증용 용역 · 변경 1건 반영',
      trackedNoticeId: 'tr',
      noticeVersionId: 'nv2',
      changeId: 'chg',
      reviewId: null,
      targetTab: 'CHANGES',
      read: false,
      readAt: null,
      createdAt: '2026-12-18T06:00:00Z',
    },
    {
      id: 'ntf-1',
      type: 'AUTO_REVIEW_ACTION_REQUIRED',
      title: '정정 후 서류 보완이 필요합니다',
      body: '검증용 용역 · 보완 필요 1건',
      trackedNoticeId: 'tr',
      noticeVersionId: 'nv2',
      changeId: null,
      reviewId: 'rev',
      targetTab: 'CHECKLIST',
      read: false,
      readAt: null,
      createdAt: '2026-12-18T05:55:00Z',
    },
  ]
  await page.goto('./#/notices')
  await signIn(page)

  const bell = btn(page, '알림')
  await expect(bell).toContainText('2')
  await bell.click()

  const dialog = page.getByRole('dialog', { name: '알림' })
  await expect(dialog).toContainText('정정공고(001)가 반영되었습니다')
  await expect(dialog).toContainText('정정 후 서류 보완이 필요합니다')

  await dialog.getByRole('button', { name: /정정공고\(001\)가 반영되었습니다/ }).click()
  await expect(tab(page, '정정 비교')).toHaveAttribute('aria-selected', 'true')
  await expect(bell).toContainText('1')

  await bell.click()
  await dialog.getByLabel('안 읽은 알림만').check()
  await expect(dialog).not.toContainText('정정공고(001)가 반영되었습니다')
  await expect(dialog).toContainText('정정 후 서류 보완이 필요합니다')

  await btn(dialog, '모두 읽음').click()
  await expect(dialog).toContainText('안 읽은 알림이 없습니다.')
  await btn(dialog, '닫기').click()
  await expect(bell).not.toContainText('1')
})

test('내 계정에서 이메일 알림을 끄고 켜며, 마감 임박 알림은 제출 표시 탭으로 이동한다', async ({ page }) => {
  const state = await mock(page)
  state.account = { ...user, emailVerifiedAt: at, emailNotificationsEnabled: true }
  state.notifications = [{
    id: 'ntf-3',
    type: 'DEADLINE_APPROACHING',
    title: '입찰 마감이 24시간 안으로 다가왔습니다',
    body: '검증용 용역 · 미제출 1건',
    trackedNoticeId: 'tr',
    noticeVersionId: 'nv2',
    changeId: null,
    reviewId: null,
    targetTab: 'SUBMISSION',
    read: false,
    readAt: null,
    createdAt: '2026-12-18T06:00:00Z',
  }]
  await page.goto('./#/notices')
  await signIn(page)

  await btn(page, '내 계정').click()
  const account = page.getByRole('dialog', { name: '내 계정' })
  const toggle = account.getByRole('checkbox', { name: '이메일 알림 받기' })
  await expect(toggle).toBeChecked()
  await expect(toggle).toHaveAccessibleDescription('정정 반영, 서류 보완 필요, 마감 임박 안내를 인증한 이메일로 받아요.')
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  state.failPreference = true
  await toggle.click()
  await expect(account.getByRole('alert')).toBeVisible()
  await expect(toggle).not.toBeChecked()
  state.failPreference = false
  await toggle.click()
  await expect(toggle).toBeChecked()
  expect(state.preferenceCalls).toEqual([false, true])
  await btn(account, '닫기').click()

  await btn(page, '알림').click()
  const dialog = page.getByRole('dialog', { name: '알림' })
  await expect(dialog).toContainText('마감 임박')
  await dialog.getByRole('button', { name: /입찰 마감이 24시간 안으로 다가왔습니다/ }).click()
  await expect(tab(page, '제출 표시')).toHaveAttribute('aria-selected', 'true')
})

// These mocked scenarios verify what the web client reads and writes. Alert
// delivery counts for S07 and S08 must be measured independently in Spring.
async function reviewFixture(page) {
  const state = await mock(page)
  state.docs = [{ id: 'doc', fileName: 'proof.pdf', sizeBytes: 123, uploadedAt: at, isCurrent: true }]
  state.compare = true
  state.reviewStarted = true
  state.poll = 1
  state.account = { ...user, emailVerifiedAt: at, emailNotificationsEnabled: true }
  const calls = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (!path.startsWith('/api/v1/') || path.startsWith('/api/v1/auth/')) return
    if (req.method() !== 'GET' || path.endsWith('/email')) calls.push(req.method() + ' ' + path)
  })
  return { state, calls }
}

async function expectNoMailControls(page) {
  await expect(page.getByRole('dialog', { name: /메일/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /메일 검토|발송 승인|발송 거절|발송 취소/ })).toHaveCount(0)
  await expect(page.getByText(/승인 대기|메일 본문 미리보기|30초|취소할 수 있어요/)).toHaveCount(0)
}

for (const [label, fields, fromHistory] of [
  ['현재 응답', {}, true],
  ['구버전 대기 응답', { emailStatus: 'WAITING_APPROVAL' }],
  ['구버전 예약 응답', { emailStatus: 'PENDING' }],
]) {
  test(`CP11 ${label}에서 보완 알림은 읽음만 기록하고 요건별 검토 결과를 연다`, async ({ page }) => {
    await page.clock.install()
    const { state, calls } = await reviewFixture(page)
    state.notifications = [{ ...reminderEmail, ...fields }]
    await page.goto(fromHistory ? './#/detail?id=tr&tab=checklist&versionId=nv1' : './#/notices')
    await signIn(page)
    if (fromHistory) await expect(page.getByLabel('공고 버전')).toHaveValue('nv1')
    else await expect(noticeList(page).getByText(version.title)).toBeVisible()
    const bell = btn(page, '알림')
    await expect(bell).toContainText('1')
    await bell.click()
    const inbox = page.getByRole('dialog', { name: '알림' })
    const reminder = inbox.getByRole('button', { name: /정정 후 서류 보완이 필요합니다/ })
    await expect(reminder).toContainText(reminderEmail.body)
    await expectNoMailControls(page)
    await page.clock.fastForward(31_000)
    await expectNoMailControls(page)
    expect(calls).toEqual([])
    expect(state.notifications[0].read).toBe(false)
    await reminder.click()
    await expect(inbox).toHaveCount(0)
    await expect(page).toHaveURL(/#\/detail\?id=tr&tab=checklist$/)
    await expect(tab(page, '체크리스트')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('heading', { name: /요건별 검토 결과/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /실적 요건.*보완 필요/ })).toBeVisible()
    await expect.poll(() => state.notifications[0].read).toBe(true)
    await expect(bell).not.toContainText('1')
    await bell.click()
    await expect(reminder).toBeVisible()
    await expectNoMailControls(page)
    await inbox.getByLabel('안 읽은 알림만').check()
    await expect(inbox).toContainText('안 읽은 알림이 없습니다.')
    expect(calls).toEqual(['PATCH /api/v1/notifications/notification-1/read'])
  })
}

test('CP11 메일 링크로 검토 결과를 열고 새로고침해도 분석·발송·읽음을 요청하지 않는다', async ({ page }) => {
  const { state, calls } = await reviewFixture(page)
  state.notifications = [{ ...reminderEmail }]
  await page.goto('./#/detail?id=tr&tab=checklist')
  await signIn(page)
  const result = page.getByRole('button', { name: /실적 요건.*보완 필요/ })
  await expect(result).toBeVisible()
  await page.reload()
  await expect(result).toBeVisible()
  await expectNoMailControls(page)
  expect(state.reviewStarts).toBe(0)
  expect(state.notifications[0].read).toBe(false)
  expect(calls).toEqual([])
})

test('CP11 이메일을 꺼도 인앱 알림은 남고 추적 해제된 공고는 내 공고로 안내한다', async ({ page }) => {
  const { state, calls } = await reviewFixture(page)
  state.removed = true
  state.notifications = [{ ...reminderEmail }]
  await page.goto('./#/home')
  await signIn(page)
  await btn(page, '내 계정').click()
  const account = page.getByRole('dialog', { name: '내 계정' })
  const toggle = account.getByRole('checkbox', { name: '이메일 알림 받기' })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await btn(account, '닫기').click()
  await btn(page, '알림').click()
  await page.getByRole('button', { name: /정정 후 서류 보완이 필요합니다/ }).click()
  await expect(page).toHaveURL(/#\/notices$/)
  await expect(noticeList(page)).toBeVisible()
  await expect.poll(() => state.notifications[0].read).toBe(true)
  expect(state.preferenceCalls).toEqual([false])
  expect(calls).toEqual([
    'PATCH /api/v1/users/me/notification-preferences',
    'PATCH /api/v1/notifications/notification-1/read',
  ])
})

test('CP11 안 읽은 알림을 끝까지 조회하고 계정 전환 시 목록과 필터를 초기화한다', async ({ page }) => {
  const state = await mock(page)
  state.notifications = Array.from({ length: 27 }, (_, i) => ({
    ...reminderEmail, id: String(i), title: '이전 계정 알림 ' + i, read: i === 0,
  }))
  await page.goto('./#/notices')
  await signIn(page)
  await btn(page, '알림').click()
  const inbox = page.getByRole('dialog', { name: '알림' })
  const filter = inbox.getByLabel('안 읽은 알림만')
  await expect(inbox).toContainText('이전 계정 알림 0')
  await filter.check()
  await expect(inbox).not.toContainText('이전 계정 알림 0')
  await expect(inbox).toContainText('이전 계정 알림 25')
  await expect(inbox).not.toContainText('이전 계정 알림 26')
  await btn(inbox, '이전 알림 더 보기').click()
  await expect(inbox).toContainText('이전 계정 알림 26')
  await expect(inbox.getByRole('button', { name: /이전 계정 알림/ })).toHaveCount(26)
  await expect(btn(inbox, '이전 알림 더 보기')).toHaveCount(0)
  await btn(inbox, '닫기').click()
  await btn(page, '내 계정').click()
  await btn(page, '로그아웃').click()
  await expect(btn(page, '로그인')).toBeVisible()
  state.account = { ...user, id: 'another-user' }
  state.notifications = []
  await signIn(page)
  await btn(page, '알림').click()
  await expect(inbox).toContainText('아직 도착한 알림이 없습니다.')
  await expect(inbox).not.toContainText('이전 계정 알림')
  await expect(filter).not.toBeChecked()
})

for (const marked of [false, true]) {
  test(`CP9 S07 ${marked ? 'B' : 'A'} 제출 표시와 마감 알림 조회 결과를 함께 보여준다`, async ({ page }) => {
    const state = await mock(page)
    state.marked = marked
    state.docs = [{ id: 'doc', fileName: 'proof.pdf', uploadedAt: at, sizeBytes: 123, mediaType: 'application/pdf' }]
    state.reviewStarted = true
    state.poll = 1
    if (!marked) state.notifications = [{
      ...reminderEmail, type: 'DEADLINE_APPROACHING', targetTab: 'SUBMISSION',
      title: '마감까지 20시간 남았어요', body: '제안서 미제출 1건',
    }]
    await page.goto('./#/detail?id=tr&tab=submission')
    await signIn(page)
    await expect(page.getByRole('progressbar', { name: '직접 표시한 제출 단위' }))
      .toHaveAttribute('aria-valuenow', marked ? '1' : '0')
    await btn(page, '알림').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(marked ? '아직 도착한 알림이 없습니다.' : '마감까지 20시간')
    await expect(dialog.getByRole('button', { name: /메일 검토/ })).toHaveCount(0)
  })
}

test('CP9 저장 실패와 이전 차수에서의 재시도는 제출 완료를 남기지 않는다', async ({ page }) => {
  const state = await mock(page)
  let puts = 0
  await page.route('**/submission-statuses/PROPOSAL?requireLatest=true', (route) => {
    puts++
    return route.fulfill({ status: 503, json: {} })
  })
  await page.goto('./#/detail?id=tr&tab=submission')
  await signIn(page)
  await btn(page, '제안서 제출 완료로 직접 표시').click()
  await expect(btn(page, '같은 요청 다시 시도')).toBeVisible()
  await expect(page.getByText('제출 완료 · 직접 표시')).toHaveCount(0)
  state.notice.latestVersion = { ...version, id: 'nv3', officialRevision: '002' }
  await page.route('**/submission-statuses', (route) => route.fulfill({
    json: { noticeVersionId: 'nv3', officialRevision: '002', checklistStatus: 'READY', items: [] },
  }))
  await btn(page, '같은 요청 다시 시도').click()
  await expect(page.getByRole('alert')).toContainText('공고 차수나 제출 상태가 변경됐어요')
  expect(puts).toBe(1)
  expect(state.marked).toBe(false)
})

test('이메일 인증 전 계정은 이메일 알림 설정을 바꿀 수 없다', async ({ page }) => {
  const state = await mock(page)
  state.account = { ...user, emailVerifiedAt: null, emailNotificationsEnabled: true }
  await page.goto('./#/notices')
  await signIn(page)
  await btn(page, '내 계정').click()
  const account = page.getByRole('dialog', { name: '내 계정' })
  await expect(account.getByRole('checkbox', { name: '이메일 알림 받기' })).toBeDisabled()
  await expect(account).toContainText('이메일 인증을 마친 계정만')
})

test('잘못된 PDF는 전송하지 않고 전송 취소 뒤 서류를 다시 조회한다', async ({ page }) => {
  const state = await mock(page)
  await page.goto('./#/detail?id=tr&tab=documents')
  await signIn(page)
  const input = page.locator('input[type=file]')
  await expect(input).toHaveAttribute('accept', '.pdf,application/pdf')
  await input.setInputFiles({
    name: 'a.docx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('example'),
  })
  await expect(page.getByText(/PDF 파일.*만 업로드할 수 있어요/)).toBeVisible()
  await input.setInputFiles({
    name: 'bad.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('not a pdf'),
  })
  await expect(page.getByText(/파일 내용이 PDF 형식이 아니에요/)).toBeVisible()
  await expect(btn(page, '서류 추가')).toBeDisabled()
  expect(state.posted).toHaveLength(0)
  await input.setInputFiles({
    name: 'ok.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.5'),
  })
  const hold = Promise.withResolvers()
  // Hold a real XHR before its response, with a deterministic partial upload even on loopback.
  await page.evaluate(() => {
    const send = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.send = function (body) {
      const partial = new ProgressEvent('progress', { lengthComputable: true, loaded: 1, total: 4 })
      for (const type of ['progress', 'load']) {
        this.upload.addEventListener(type, (event) => {
          if (event !== partial) event.stopImmediatePropagation()
        }, true)
      }
      send.call(this, body)
      this.upload.dispatchEvent(partial)
    }
  })
  const keys = []
  await page.route('**/tracked-notices/tr/documents', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    keys.push(route.request().headers()['idempotency-key'])
    await hold.promise
    await route.abort().catch(() => {})
  })
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/documents'))
  await btn(page, '서류 추가').click()
  await sent
  const progress = page.getByRole('progressbar', { name: '서류 전송률' })
  await expect(progress).toBeVisible()
  await expect(progress).toHaveAttribute('value', '25')
  const refresh = page.waitForRequest((r) => r.method() === 'GET' && r.url().endsWith('/documents'))
  await btn(page, '전송 취소').click()
  hold.resolve()
  await expect(page.getByText(/전송 요청을 취소했습니다/)).toBeVisible()
  await refresh
  await expect(input).toBeDisabled()
  await expect(btn(page, '같은 요청 다시 시도')).toBeEnabled()
  const recheck = page.waitForRequest((r) => r.method() === 'GET' && r.url().endsWith('/documents'))
  await btn(page, '목록 다시 확인').click()
  await recheck
  await expect(btn(page, '같은 요청 다시 시도')).toBeEnabled()
  await btn(page, '확인 종료').click()
  await expect(btn(page, '같은 요청 다시 시도')).toHaveCount(0)
  await expect(input).toBeEnabled()
  expect(keys).toHaveLength(1)
  expect(keys[0]).toBeTruthy()
  expect(state.reviewStarts).toBe(0)
})

const proofFile = { name: 'proof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 proof') }

test('전송 완료 뒤 취소를 막고, 응답 유실 후 늦게 저장된 파일은 같은 키로 한 번만 등록한다', async ({ page, baseURL }) => {
  // Fulfilling the upload via a Playwright route can omit the native XHR upload events.
  // Use a loopback endpoint for this POST only. All other API calls still use mock().
  const { createServer } = await import('node:http')
  const requests = []
  const saved = new Map()
  const state = await mock(page)
  function commit(key) {
    if (!saved.has(key)) {
      const doc = {
        id: 'doc-' + saved.size, fileName: proofFile.name, sizeBytes: proofFile.buffer.length,
        mediaType: proofFile.mimeType, uploadedAt: at, isCurrent: true, replacesDocumentId: null,
      }
      saved.set(key, doc)
      state.docs.push(doc)
    }
    return saved.get(key)
  }
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/v1/tracked-notices/tr/documents') {
      res.writeHead(404).end()
      return
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const key = req.headers['idempotency-key']
    requests.push({ key, body: Buffer.concat(chunks), res })
    if (requests.length === 1) return
    res.writeHead(201, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ document: commit(key) }))
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  try {
    const origin = 'http://127.0.0.1:' + server.address().port
    await page.route(origin + '/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path.startsWith('/api/')) return route.fallback()
      const asset = new URL(baseURL)
      asset.pathname = path
      return route.fulfill({ response: await route.fetch({ url: asset.href }) })
    })
    await page.route('**/tracked-notices/tr/documents', (route) =>
      route.request().method() === 'POST' ? route.continue() : route.fallback(),
    )
    await page.goto(origin + '/#/detail?id=tr&tab=documents')
    await signIn(page)
    // A transport retry need not correspond to a second application-level send().
    await page.evaluate(() => {
      const send = XMLHttpRequest.prototype.send
      window.__uploadSends = 0
      XMLHttpRequest.prototype.send = function (body) {
        if (body instanceof FormData && body.get('file') instanceof File) window.__uploadSends++
        return send.call(this, body)
      }
    })
    async function checkPosts(stage, expected) {
      const xhrSends = await page.evaluate(() => window.__uploadSends)
      const counts = { xhrSends, serverPosts: requests.length, storedDocuments: state.docs.length }
      await test.info().attach(stage, { body: JSON.stringify(counts), contentType: 'application/json' })
      expect(counts).toEqual(expected)
    }
    const input = page.locator('input[type=file]')
    await input.setInputFiles(proofFile)
    await btn(page, '서류 추가').click()
    await expect.poll(() => requests.length).toBe(1)
    const first = requests[0]
    expect(first.key).toBeTruthy()
    expect(first.body.includes(proofFile.buffer)).toBe(true)
    await expect(page.getByText('전송 완료 · 서버 확인 중')).toBeVisible()
    await expect(btn(page, '전송 취소').and(page.locator(':enabled'))).toHaveCount(0)

    const lookup = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().endsWith('/documents'))
    // Send the headers before dropping the receipt. Destroying a connection before any
    // response bytes arrive can cause the browser to replay the POST on a new socket.
    first.res.writeHead(201, {
      'Content-Type': 'application/json',
      'Content-Length': 128,
      Connection: 'close',
    }).end('{"document":')
    const initial = await lookup
    await checkPosts('first-lookup', { xhrSends: 1, serverPosts: 1, storedDocuments: 0 })
    expect((await initial.json()).items).toEqual([])
    commit(first.key)
    await expect(btn(page, 'proof.pdf 다운로드')).toBeVisible({ timeout: 8000 })
    await expect(input).toBeDisabled()
    // A separate operation must not discard this notice's pending retry key.
    await tab(page, /제출 표시/).click()
    await btn(page, '제안서 제출 완료로 직접 표시').click()
    await expect(btn(page, '제안서 제출 완료 표시 해제')).toBeEnabled()
    await tab(page, /검토 서류/).click()
    await checkPosts('before-retry', { xhrSends: 1, serverPosts: 1, storedDocuments: 1 })
    await btn(page, '같은 요청 다시 시도').click()
    await expect(btn(page, '서류 검토 실행')).toBeEnabled()
    await expect(input).toBeEnabled()
    await checkPosts('after-retry', { xhrSends: 2, serverPosts: 2, storedDocuments: 1 })
    expect(requests.map((r) => r.key)).toEqual([first.key, first.key])
    expect(requests[1].body.includes(proofFile.buffer)).toBe(true)
    expect(state.docs).toHaveLength(1)
    await expect(page.getByRole('heading', { name: /현재 검토 서류/ })).toContainText('1')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('업로드 성공 뒤 상세 조회만 실패하면 파일을 다시 보내지 않고 목록만 복구한다', async ({ page }) => {
  const state = await mock(page)
  state.retries = 1 // Accept the first upload.
  await page.goto('./#/detail?id=tr&tab=documents')
  await signIn(page)
  const input = page.locator('input[type=file]')
  await input.setInputFiles(proofFile)
  await page.route('**/tracked-notices/tr', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
  await btn(page, '서류 추가').click()
  await expect(btn(page, '다시 불러오기')).toBeVisible()
  await expect(input).toBeDisabled()
  await expect(btn(page, '같은 요청 다시 시도')).toHaveCount(0)
  await btn(page, '다시 불러오기').click()
  await expect(btn(page, 'proof.pdf 다운로드')).toBeVisible()
  await expect(input).toBeEnabled()
  expect(state.posted).toHaveLength(1)
  expect(state.reviewStarts).toBe(0)
})

for (const font of ['기본 글꼴', 'Pretendard']) {
  test(`첨부 순서와 종류로 찾아 모바일에서 근거가 있는 PDF 쪽을 연다 · ${font}`, async ({ page, context }) => {
    await checkMobilePdf(page, context, font)
  })
}

async function checkMobilePdf(page, context, font) {
  const state = await mock(page)
  const sample = await context.newPage()
  await sample.setContent('<p style="break-after:page">First</p><p style="break-after:page">Second</p><p>실적 2건 이상</p>')
  if (font === 'Pretendard') {
    const file = new URL(import.meta.resolve('pretendard/dist/web/static/woff2/Pretendard-Regular.woff2'))
    const source = readFileSync(file).toString('base64')
    await sample.addStyleTag({ content: `
      @font-face { font-family: Sample; src: url(data:font/woff2;base64,${source}) }
      p { font-family: Sample }
    ` })
    await sample.evaluate(async () => { await document.fonts.load('16px Sample', '실적 2건 이상') })
  }
  await sample.evaluate(async () => { await document.fonts.ready })
  state.pdf = await sample.pdf()
  await sample.close()
  state.notice.latestVersion.attachments = [
    { id: 'form', fileName: '서식.hwp', documentKind: 'FORM', sourceSequence: 2 },
    { id: 'att', fileName: '요청서.pdf', documentKind: 'RFP', sourceSequence: 1 },
  ]
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./#/detail?id=tr')
  await signIn(page)
  await page.getByText('공고 첨부파일 2개').click()
  await expect(page.locator('details li').first()).toContainText('요청서.pdf')
  await expect(page.getByText('요건 1개 근거')).toBeVisible()
  await page.getByLabel('첨부파일 종류').selectOption({ label: '서식' })
  await expect(btn(page, '미리보기')).toHaveCount(0)
  await page.getByLabel('첨부파일 종류').selectOption('')
  await page.getByLabel('첨부파일 검색').fill('요청서')
  await expect(btn(page, '미리보기')).toBeVisible()
  await expect(page.getByText('서식.hwp')).toHaveCount(0)
  await page
    .getByRole('button', { name: /요청서.pdf.*근거 발췌/ })
    .first()
    .click()
  await btn(page, 'PDF에서 근거 보기').click()
  const dialog = page.getByRole('dialog', { name: 'PDF 미리보기' })
  await expect(dialog.locator('canvas[aria-label="3쪽"]')).toBeVisible()
  await expect(dialog.getByLabel('PDF 문구 검색')).toHaveValue('실적 2건 이상')
  await expect(dialog.locator('mark').first()).toBeVisible()
  await btn(dialog, '이전 쪽').click()
  await expect(dialog.locator('canvas[aria-label="2쪽"]')).toBeVisible()
  await expect(dialog.locator('mark')).toHaveCount(0)
  await dialog.getByLabel('PDF 문구 검색').fill('실적２건')
  await btn(dialog, '다음 찾기').click()
  await expect(dialog.locator('canvas[aria-label="3쪽"]')).toBeVisible()
  await expect(dialog.locator('mark').first()).toBeVisible()
  await btn(dialog, '미리보기 닫기').click()
  await btn(page, '근거 창 닫기').click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
}

test('완료된 두 버전의 이전 요건 ID를 따라 서버 검토 결과를 비교한다', async ({ page }) => {
  const state = await mock(page)
  state.docs = [{ id: 'doc', fileName: 'proof.pdf', sizeBytes: 123, uploadedAt: at, isCurrent: true }]
  state.compare = true
  state.reviewStarted = true
  state.poll = 1
  await page.goto('./#/detail?id=tr&tab=changes')
  await signIn(page)
  await btn(page, '정정 전후 검토 결과 비교').click()
  await expect(page.getByText('충족 → 보완 필요')).toBeVisible()
  await expect(page.getByText('두 검토에 같은 서류를 사용했습니다.')).toBeVisible()
  expect(state.reviewStarts).toBe(0)
  await btn(page, '이전 요건 보기').click()
  await expect(page.getByLabel('공고 버전')).toHaveValue('nv1')
})
