import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { demoNow, initialNotices } from '../src/data.ts'

const server = await createServer({
  cacheDir: 'node_modules/.vite-render-tests',
  server: { middlewareMode: true, hmr: false, watch: null },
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
  const empty = render(home, { route: { page: 'home' }, notices: [] })
  assert.match(empty, /첫 공고/)
  assert.doesNotMatch(empty, /실적증명서 1건 추가/)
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
})
