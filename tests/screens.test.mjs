import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { demoNow, initialNotices } from '../src/data.ts'

const server = await createServer({
  cacheDir: 'node_modules/.vite-render-tests',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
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

test('connected review demo exposes server sample actions without a file picker', async () => {
  const details = await load('detail/NoticeDetail')
  const notice = {
    ...initialNotices[0],
    phase: 'FAILED',
    failure: '예제 파일을 읽지 못했습니다. 서류를 다시 업로드해 주세요.',
  }
  const html = render(details, {
    route: { page: 'detail', id: notice.id, tab: 'documents' },
    notice,
    demoReview: { busy: false, error: '', start: () => {} },
    upload: () => {},
    mark: () => {},
    remove: () => {},
  })
  assert.match(html, /예제 서류 검토/)
  assert.match(html, /읽을 수 없는 서류 검토/)
  assert.match(html, /서류를 다시 업로드/)
  assert.doesNotMatch(html, /type="file"/)
})
