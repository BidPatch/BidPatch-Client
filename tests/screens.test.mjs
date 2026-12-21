import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { demoNow, initialNotices } from '../src/data.ts'

const server = await createServer({
  cacheDir: 'node_modules/.vite-render-tests',
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
})
after(() => server.close())
const view = { notices: initialNotices, now: demoNow, go: () => {} }
const load = async (name) => (await server.ssrLoadModule('/src/' + name + '.tsx')).default
const render = (component, props) =>
  renderToStaticMarkup(createElement(component, { ...view, ...props }))

test('dashboard has actionable tasks and a separate first-use message', async () => {
  const home = await load('dashboard/Dashboard')
  const full = render(home, { route: { page: 'home' } })
  assert.match(full, /실적증명서 1건 추가/)
  assert.match(full, /D-1/)
  assert.match(full, /월간 공고 일정/)
  assert.match(full, /2026년 12월 12일 토요일, 일정 3건/)
  assert.match(full, /미처리 업무 <b>4건/)
  assert.doesNotMatch(full, /오늘 할 일|마감 임박|최근 정정|다가오는 마감/)
  const empty = render(home, { route: { page: 'home' }, notices: [] })
  assert.match(empty, /첫 공고/)
  assert.doesNotMatch(empty, /실적증명서 1건 추가/)
})

test('달력은 하루 최대 3개를 보여 주고 우측 패널은 모든 공고를 표시한다', async () => {
  const home = await load('dashboard/Dashboard')
  const notices = Array.from({ length: 5 }, (_, i) => ({
    ...initialNotices[0], id: String(i), title: '공고 ' + i, deadline: demoNow,
    changes: [], items: [], units: [],
  }))
  const html = render(home, { route: { page: 'home' }, notices })
  const [month, agenda] = html.split('id="day-details"')
  assert.equal(month.match(/data-kind="DEADLINE"/g).length, 3)
  assert.match(month, /\+2건 /)
  assert.equal(agenda.match(/data-kind="DEADLINE"/g).length, 5)
  assert.match(agenda, /공고 4/)
  assert.match(agenda, /제출 상태 미확인/)
})

test('선택한 달에 관계없이 미처리 집계를 유지하고 일부 조회 실패를 알린다', async () => {
  const home = await load('dashboard/Dashboard')
  const html = render(home, {
    route: { page: 'home', calendarDay: '2027-01-12' },
    notices: [{ ...initialNotices[0], unavailable: ['정정 내역'] }],
  })
  assert.match(html, /2027년 1월/)
  assert.match(html, /미처리 업무 <b>1건/)
  assert.match(html, /정정 내역 조회 불가/)
  assert.match(html, /이 날짜에 확인된 일정이 없습니다/)
})

test('검토 결과 조회 실패를 업무 완료로 표시하지 않고 이전 수집본 마감일을 구분한다', async () => {
  const home = await load('dashboard/Dashboard')
  const row = { ...initialNotices[0], phase: 'FAILED', unavailable: ['검토 결과'] }
  const route = { page: 'home', calendarDay: '2026-12-13' }
  const html = render(home, { route, notices: [row] })
  assert.match(html, /미처리 업무 <b>미확인/)
  assert.doesNotMatch(html, /현재 미처리 업무가 없습니다/)
  assert.match(html, /17:00/)
  assert.match(render(home, { route, notices: [{ ...row, collectionStatus: 'RUNNING' }] }),
    /이전 수집본 기준/)
})

test('시간대가 생략된 마감도 한국 시간으로 남은 날짜를 계산한다', async () => {
  const home = await load('dashboard/Dashboard')
  const task = { ...initialNotices[0].items[0], requirement: { dueAt: '2026-12-13T17:00:00' } }
  const html = render(home, { route: { page: 'home' }, notices: [{ ...initialNotices[0], items: [task] }] })
  assert.match(html, /D-1/)
})

test('all lists render with data and with empty results and honor the urgent filter', async () => {
  const lists = await load('lists/Lists')
  const urgent = render(lists, { route: { page: 'notices', filter: 'urgent' } })
  assert.match(urgent, /통합 업무 시스템/)
  assert.doesNotMatch(urgent, /무예 백과/)
  for (const page of ['notices', 'changes', 'tasks', 'documents']) {
    const full = render(lists, { route: { page } })
    assert.match(full, /통합 업무 시스템/)
    assert.doesNotMatch(render(lists, { route: { page }, notices: [] }), /통합 업무 시스템/)
  }
})

test('import results distinguish saved, checked and selected revisions', async () => {
  const { ImportResultRow } = await server.ssrLoadModule('/src/lists/ImportResults.tsx')
  const base = { noticeNumber: 'R26BK01503660', outcome: 'TRACKED', trackedNoticeId: 'tracked' }
  const row = (item) => render(ImportResultRow, { item: { ...base, ...item } })

  const confirmed = row({ observedRevision: '002', confirmedRevision: '003', collectedRevision: '003' })
  assert.match(confirmed, /R26BK01503660 · 003차/)
  assert.match(confirmed, /선택한 차수 002차/)
  assert.doesNotMatch(confirmed, /조회에서 확인한 차수/)

  const legacy = row({ officialRevision: '002' })
  assert.match(legacy, /선택한 차수 002차/)
  assert.doesNotMatch(legacy, /R26BK01503660 · 002차/)

  const same = row({ observedRevision: '2', confirmedRevision: '002', collectedRevision: '002' })
  assert.match(same, /R26BK01503660 · 002차/)
  assert.doesNotMatch(same, /선택한 차수/)

  const checkedOnly = row({ outcome: 'FAILED', observedRevision: '002', confirmedRevision: '003', collectedRevision: null })
  assert.match(checkedOnly, /조회에서 확인한 차수 003차/)
  assert.match(checkedOnly, /선택한 차수 002차/)
  assert.doesNotMatch(checkedOnly, /R26BK01503660 · 003차/)
  const unknown = row({ observedRevision: null, confirmedRevision: null, collectedRevision: null })
  assert.match(unknown, /R26BK01503660/)
  assert.doesNotMatch(unknown, /선택한 차수/)
})

test('the tracked list marks the last collected revision while a newer version is pending', async () => {
  const lists = await load('lists/Lists')
  const { summary } = await server.ssrLoadModule('/src/api/notices.ts')
  const collected = { id: 'v1', title: '수집된 공고', officialRevision: '002', versionNumber: 1 }
  const notice = summary({
    trackedNoticeId: 'tracked',
    noticeNumber: 'R26BK01503660',
    status: 'ACTIVE',
    collectionStatus: 'RUNNING',
    latestVersion: collected,
  })
  assert.equal(notice.revision, '002')
  assert.equal(notice.versionId, 'v1')
  assert.equal(notice.title, collected.title)
  const html = render(lists, { route: { page: 'notices' }, notices: [notice] })
  assert.match(html, /원본 수집 중/)
  assert.match(html, /마지막 수집 차수 002/)
  assert.doesNotMatch(html, /공식 차수 002/)
  const ready = render(lists, { route: { page: 'notices' }, notices: [summary({
    trackedNoticeId: 'tracked',
    noticeNumber: 'R26BK01503660',
    status: 'ACTIVE',
    collectionStatus: 'READY',
    latestVersion: { ...collected, officialRevision: '003' },
  })] })
  assert.match(ready, /공식 차수 003/)
})

test('detail tabs render on valid, unavailable and pending notice data', async () => {
  const details = await load('detail/NoticeDetail')
  const current = initialNotices[0]
  for (const notice of [current, initialNotices.at(-1), { ...current, phase: 'REVIEWING' }]) {
    for (const tab of ['checklist', 'changes', 'documents', 'submission']) {
      const route = { page: 'detail', id: notice.id, tab }
      const html = render(details, { route, notice, upload: () => {}, mark: () => {}, remove: () => {} })
      assert.ok(html.includes(notice.title))
      if (notice === current && tab === 'changes') assert.match(html, /실적증명서/)
      if (notice === current && tab === 'documents') assert.match(html, /실적증명서.pdf/)
    }
  }
  const notRequested = {
    ...current,
    phase: 'NOT_REQUESTED',
    checklistStatus: 'READY',
    documentLoadState: 'READY',
    items: current.items.map((item) => ({ ...item, unreviewed: true })),
  }
  const detailHtml = render(details, {
    live: true,
    route: { page: 'detail', id: notRequested.id, tab: 'checklist' },
    notice: notRequested,
    upload: () => {},
    mark: () => {},
    remove: () => {},
    startReview: () => {},
  })
  assert.match(detailHtml, /서류 검토를 시작할 수 있어요/)
  assert.match(detailHtml, /서류 검토 실행/)
  const home = await load('dashboard/Dashboard')
  assert.match(render(home, { route: { page: 'home' }, notices: [notRequested] }), /서류 검토 실행 전 1건/)
  const lists = await load('lists/Lists')
  const listHtml = render(lists, { route: { page: 'notices' }, notices: [notRequested] })
  assert.match(listHtml, /서류 검토 실행 전/)
  assert.match(listHtml, /검토 실행 필요/)

  const { formatExcerpt } = await server.ssrLoadModule('/src/detail/excerpt.ts')
  assert.equal(formatExcerpt('단종·유지관\n리 종료 예정'), '단종·유지관 리 종료 예정')
  assert.equal(formatExcerpt('유효기간: 2026-12-10 ~ 2028-12-\n09'), '유효기간: 2026-12-10 ~ 2028-12-09')
  assert.equal(formatExcerpt('항목 | 금액\n실적 | 3,000만원'), '항목 | 금액\n실적 | 3,000만원')
  assert.equal(formatExcerpt('1. 상주인력\n2. 비상연락망'), '1. 상주인력\n2. 비상연락망')
})

test('서류 조회 실패나 이전 전송 미확인 중에는 추가·교체·삭제·검토 실행을 막는다', async () => {
  const details = await load('detail/NoticeDetail')
  const current = initialNotices[0]
  const show = (documentLoadState, documentPending) => render(details, {
    route: { page: 'detail', id: current.id, tab: 'documents' },
    live: true, documentPending, reloadDocuments() {}, startReview() {},
    notice: { ...current, phase: 'NOT_REQUESTED', checklistStatus: 'READY', documentLoadState },
  }).replace(/<svg.*?<\/svg>/g, '')
  for (const html of [show('FAILED', false), show('READY', true)]) {
    assert.match(html, /사용 용량 확인 불가/)
    assert.match(html, /type="file"[^>]*disabled/)
    assert.doesNotMatch(html, /남은 용량|서류 검토 실행<\/button>|첫 서류 추가하기/)
  }
  assert.match(show('FAILED', false), /서류 목록 다시 조회/)
  const pending = show('READY', true)
  assert.match(pending, /이전 전송 결과를 먼저 확인해 주세요/)
  assert.match(pending, /<button[^>]*disabled[^>]*>교체<\/button>/)
  assert.match(pending, /aria-label="[^"]+ 삭제"[^>]*disabled/)
  const ready = show('READY', false)
  assert.match(ready, /남은 용량/)
  assert.match(ready, /서류 검토 실행<\/button>/)
})

test('첨부파일 종류·순번이 없으면 분류를 추측하지 않고 원래 순서와 검색을 유지한다', async () => {
  const component = await load('detail/Attachments')
  const attachments = ['제안요청서.pdf', '공고문.pdf', '붙임.hwp', '기타.pdf', '안내.xlsx']
    .map((fileName, id) => ({ id: String(id), fileName, sourceUrl: null }))
  const html = render(component, { notice: { ...initialNotices[0], attachments } })
  assert.match(html, /첨부파일 검색/)
  assert.doesNotMatch(html, /첨부파일 종류/)
  assert.match(html, /제안요청서.pdf.*공고문.pdf.*붙임.hwp.*기타.pdf.*안내.xlsx/)
})

test('빈 목록과 기존 목록의 등록 영역, 예전 링크 및 직접 등록 결과', async () => {
  const lists = await load('lists/Lists')
  const route = { page: 'notices' }
  const registration = { input: 'R99BK00000001-001', message: '', locked: false, pending: false }
  const empty = render(lists, { notices: [], route, registration })
  assert.match(empty, /나라장터 공고번호로 등록/)
  assert.match(empty, /입찰공고번호 복사/)
  assert.match(empty, /입력한 차수 <b>001/)
  assert.doesNotMatch(empty, /가져오기 ID|확장으로|이상한 값|role="alert"/)
  const existing = render(lists, { route, registration })
  assert.match(existing, /나라장터 공고번호로 등록/)
  assert.doesNotMatch(existing, /공고 등록하기|공고 등록 닫기/)
  assert.match(existing, /aria-expanded="false" aria-controls="notice-registration-content"/)
  assert.match(existing, /id="notice-registration-content"[^>]* hidden=""/)
  assert.match(empty, /aria-expanded="true" aria-controls="notice-registration-content"/)
  assert.doesNotMatch(empty, /id="notice-registration-content"[^>]* hidden=/)
  const trapped = render(lists, { route, registration: { ...registration, locked: true, action: '상태 다시 확인', message: '확인 중' } })
  assert.match(trapped, /상태 다시 확인/)
  assert.match(trapped, /readonly=""/i)
  const second = { ...registration, suggestedNumber: 'R99BK00000002', message: '결과 확인 필요' }
  const waiting = render(lists, { route, registration: { ...second, locked: true, endLookup() {} } })
  assert.match(waiting, /조회를 끝내고 다른 번호 입력/)
  assert.match(waiting, /진행 중인 등록을 확인한 후/)
  assert.doesNotMatch(waiting, /번호로 바꾸기/)
  assert.match(render(lists, { route, registration: second }), /번호로 바꾸기/)
  const result = {
    importId: 'internal-id', status: 'PARTIAL_FAILED', failure: { code: 'G2B_TIMEOUT', retryable: true },
    items: [
      { outcome: 'TRACKED', noticeNumber: 'ABC', trackedNoticeId: 'tr' },
      { outcome: 'FAILED', noticeNumber: 'BAD', reasonCode: 'G2B_TIMEOUT' },
      { outcome: 'FAILED', noticeNumber: 'OTHER', reasonCode: 'AUTHENTICATION_FAILED' },
    ],
  }
  const old = render(lists, { route: { ...route, filter: 'import', importId: result.importId },
    registration: { ...registration, result, readOnly: true } })
  assert.doesNotMatch(old, /internal-id|id="notice-number"/)
  assert.match(old, /상세 보기/)
  assert.equal(old.match(/번호로 등록/g)?.length, 1)
  assert.match(old, /연동 설정/)
})

test('마감·미확인 결과에서 추적 등록 여부에 맞는 안내와 후속 동작을 표시한다', async () => {
  const results = await load('lists/ImportResults')
  const notice = { ...initialNotices[0], revision: '002' }
  const show = (item) => render(results, {
    notices: [notice],
    onEdit() {},
    registration: { result: { status: 'COMPLETED', items: [{ noticeNumber: notice.number, ...item }] } },
  })
  for (const [outcome, reasonCode, message] of [
    ['SKIPPED_ENDED', 'BID_ENDED', /추적 등록 후 공고가 마감되거나 취소/],
    ['UNVERIFIED', 'STATUS_UNVERIFIED', /추적 등록 후 공고의 진행 상태를 확인하지 못했어요/],
    ['UNVERIFIED', 'NOTICE_NOT_FOUND', /추적 등록 후 나라장터에서 공고를 다시 찾지 못했어요/],
  ]) {
    const html = show({ outcome, reasonCode, trackedNoticeId: notice.id, confirmedRevision: '003', collectedRevision: null })
    assert.match(html, message)
    assert.match(html, /data-tone="warning"/)
    assert.match(html, /상세 보기/)
    assert.match(html, /003차 확인 · 002차 원문 보관 중/)
    assert.doesNotMatch(html, /등록하지 않았어요|번호 수정|다른 번호 입력|오타|다시 등록 시도|원문 다시 수집/)
  }
  const ended = show({ outcome: 'SKIPPED_ENDED', trackedNoticeId: null })
  assert.match(ended, /등록하지 않았어요/)
  assert.match(ended, /다른 번호 입력/)
  const missing = show({ outcome: 'UNVERIFIED', reasonCode: 'NOTICE_NOT_FOUND' })
  assert.match(missing, /오타/)
  assert.match(missing, /번호 수정/)
  assert.doesNotMatch(ended + missing, /상세 보기|추적 등록 후/)
})

test('수집 실패에서는 확인한 차수와 저장한 차수, 목록 실패에서는 목록 복구만 표시', async () => {
  const lists = await load('lists/Lists')
  const notice = { ...initialNotices[0], revision: '002', collectionStatus: 'FAILED', phase: 'FAILED' }
  const item = { outcome: 'FAILED', noticeNumber: notice.number, trackedNoticeId: notice.id, confirmedRevision: '003', collectedRevision: null }
  const result = { status: 'FAILED', items: [item], failure: { retryable: true } }
  const registration = { input: notice.number, result, highlightId: notice.id }
  const props = { route: { page: 'notices', filter: 'import' }, notices: [notice] }
  const html = render(lists, { ...props, registration })
  assert.match(html, /003차 확인 · 002차 원문 보관 중/)
  assert.match(html, /원문 다시 수집/)
  assert.match(html, /data-registered="true"/)
  const details = await load('detail/NoticeDetail')
  const detail = render(details, { route: { page: 'detail', id: notice.id }, notice })
  assert.match(detail, /이 번호로 공고 등록 열기/)
  const success = { status: 'COMPLETED', items: [{ ...item, outcome: 'TRACKED', collectedRevision: '003' }] }
  const stale = render(lists, { ...props, registration: { ...registration, result: success, listError: true } })
  assert.match(stale, /내 공고에 등록했어요/)
  assert.match(stale, /목록 다시 불러오기/)
  assert.match(stale, /type="submit"[^>]*disabled/)
})


test('공고 등록 헤더는 항상 표시되며 직접 등록 경로에선 내용이 펼쳐진다', async () => {
  const lists = await load('lists/Lists')
  for (const filter of [undefined, 'active', 'import']) {
    const html = render(lists, {
      route: { page: 'notices', filter },
      registration: { input: 'R99BK00000001', locked: false, pending: false },
    })
    assert.equal(html.match(/id="notice-registration"/g)?.length, 1)
    assert.equal(html.match(/aria-controls="notice-registration-content"/g)?.length, 1)
    assert.match(html, /id="notice-number"[^>]*value="R99BK00000001"/)
    assert.equal(/id="notice-registration-content"[^>]* hidden=/.test(html), filter !== 'import')
    assert.doesNotMatch(html, /공고 등록하기|공고 등록 닫기/)
  }
})

test('보완 메일의 본문은 평문이며 서버가 허용한 결정만 화면에 나온다', async () => {
  const { EmailPreview } = await server.ssrLoadModule('/src/notifications/EmailReview.tsx')
  const { preview, pending } = await import('./emailFixture.mjs')
  const show = (email, busy = false) => render(EmailPreview, { email, busy, trackedNoticeId: 'tr' })
  const before = show(preview)
  assert.match(before, /공식 차수 001/)
  assert.match(before, /본인 · u\*\*\*@example\.com/)
  assert.match(before, /발주기관이나 다른 사람에게는 보내지 않아요/)
  assert.doesNotMatch(before, /<input|<textarea|<select|mailto:/)
  assert.match(before, /aria-label="메일 본문 미리보기"/)
  assert.match(before, /모의 발송/)
  assert.match(before, /관련 검토 보기/)
  assert.match(before, /&lt;자료 확인&gt;/)
  assert.match(before, /발송 승인/)
  assert.match(before, /발송 거절/)
  assert.doesNotMatch(before, /발송 취소/)
  assert.equal(show(preview, true).match(/disabled=""/g).length, 3)
  const after = show(pending)
  assert.match(after, /발송 취소/)
  assert.doesNotMatch(after, /발송 승인|발송 거절/)
  const sent = show({ ...pending, status: 'SENT', simulated: false, allowedActions: [] })
  assert.match(sent, /메일을 발송했어요/)
  const skipped = show({ ...pending, status: 'SKIPPED', reasonCode: 'RECIPIENT_CHANGED', allowedActions: [] })
  assert.match(skipped, /받는 주소가 바뀌었어요/)
  assert.doesNotMatch(sent, /모의 발송|발송 취소|발송 승인|발송 거절/)
})

test('보완 안내 메일의 실제 발송과 모의 발송을 구분하고 거절 후 결정 버튼을 없앤다', async () => {
  const { EmailPreview } = await server.ssrLoadModule('/src/notifications/EmailReview.tsx')
  const { preview } = await import('./emailFixture.mjs')
  const show = (email) => render(EmailPreview, { email, busy: false, trackedNoticeId: null })
  const live = show({ ...preview, simulated: false })
  assert.match(live, /본인에게만/)
  assert.match(live, /aria-describedby="email-recipient email-guidance"/)
  assert.doesNotMatch(live, /모의 발송|email-simulation/)
  const rejected = show({ ...preview, status: 'REJECTED', revision: 1, allowedActions: [] })
  assert.match(rejected, /발송을 거절했어요/)
  assert.doesNotMatch(rejected, /<button/)
  const sent = show({ ...preview, status: 'SENT', revision: 3, allowedActions: [] })
  assert.match(sent, /모의 발송을 마쳤어요/)
  assert.doesNotMatch(sent, /메일을 발송했어요/)
})

test('동일 차수 제출 표시 A와 B의 이력을 구분하고 과거 기록은 읽기만 허용한다', async () => {
  const detail = await load('detail/NoticeDetail')
  const base = { ...initialNotices[0], revision: '001', checklistStatus: 'READY' }
  const submission = (markedAt, historical = false) => render(detail, {
    route: { page: 'detail', id: base.id, tab: 'submission' }, live: true,
    notice: { ...base, historical, units: [{ label: '제안서', code: 'PROPOSAL', markedAt }] },
  })
  const pending = submission(null)
  assert.match(pending, /제출 여부 미확인/)
  assert.match(pending, /aria-valuenow="0"/)
  const marked = submission(demoNow)
  assert.match(marked, /제출 완료 · 직접 표시/)
  assert.match(marked, /aria-valuenow="1"/)
  assert.match(marked, /마감 알림을 생략해요/)
  assert.match(submission(demoNow, true), /이전 기록은 조회만/)
})
