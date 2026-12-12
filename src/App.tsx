import { useEffect, useRef, useState } from 'react'
import {
  Menu,
  X,
  ArrowLeft,
  Search,
  Bell,
  ChevronRight,
  ListChecks,
  Files,
  CloudDownload,
  CircleHelp,
  LayoutDashboard,
  FolderOpen,
  GitCompareArrows,
  CalendarDays,
  Info,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import Dashboard from './dashboard/Dashboard'
import AccountMenu from './auth/AccountMenu'
import Lists from './lists/Lists'
import NoticeDetail from './detail/NoticeDetail'
import type { Doc, Go, Notice, Route, ViewProps } from './model'
import { dateText, demoNow, initialNotices } from './data'
import { currentDocs, finishReview, hrefFor, parseRoute, setSubmission } from './workflow'

const navigation = [
  { page: 'home', title: '대시보드', Icon: LayoutDashboard },
  { page: 'notices', title: '내 공고', Icon: FolderOpen },
  { page: 'changes', title: '정정 내역', Icon: GitCompareArrows },
  { page: 'tasks', title: '할 일', Icon: ListChecks },
  { page: 'documents', title: '검토 서류', Icon: Files },
] as const
const overlays = {
  search: '공고 검색',
  notifications: '알림',
  help: '데모 이용 안내',
}
type Overlay = keyof typeof overlays

function Dialog({
  kind,
  close,
  go,
  notices,
}: { kind: Overlay; close: () => void } & Pick<ViewProps, 'go' | 'notices'>) {
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector('input')?.focus()
    return () => dialog.close()
  }, [])
  const matches = notices.filter((n) =>
    [n.title, n.number, n.agency].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <dialog
      className="bp-dialog"
      aria-labelledby="dialog-heading"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="bp-dialog-content">
        <div className="bp-dialog-title">
          <h2 id="dialog-heading">{overlays[kind]}</h2>
          <button className="bp-square" aria-label="닫기" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {kind === 'search' && (
          <>
            <input
              type="search"
              aria-label="공고명, 번호, 기관 검색"
              placeholder="공고명, 공고번호, 기관으로 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches.length === 1)
                  go({ page: 'detail', id: matches[0].id })
              }}
            />
            {matches.map((n) => (
              <button key={n.id} className="bp-result" onClick={() => go({ page: 'detail', id: n.id })}>
                <span>
                  {n.title}
                  <small>
                    {n.agency} · {n.number}
                  </small>
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
            {!matches.length && <p>일치하는 공고가 없습니다.</p>}
          </>
        )}
        {kind === 'notifications' && (
          <>
            {notices
              .filter((n) => n.phase === 'FAILED')
              .map((n) => (
                <button
                  className="bp-result"
                  key={n.id}
                  onClick={() => go({ page: 'detail', id: n.id })}
                >
                  <span>
                    공고를 확인하지 못했습니다<small>{n.title}</small>
                  </span>
                  <ChevronRight size={18} />
                </button>
              ))}
            {notices
              .flatMap((n) => n.changes.map((c) => ({ n, c })))
              .sort((a, b) => Date.parse(b.c.detectedAt) - Date.parse(a.c.detectedAt))
              .map(({ n, c }) => (
                <button
                  key={n.id + c.id}
                  className="bp-result"
                  onClick={() => go({ page: 'detail', id: n.id, tab: 'changes', itemId: c.id })}
                >
                  <span>
                    {c.summary}
                    <small>
                      {n.title} · {dateText(c.detectedAt)}
                    </small>
                  </span>
                  <ChevronRight size={18} />
                </button>
              ))}
          </>
        )}
        {kind === 'help' && (
          <>
            <p>데모 기준일은 2026년 12월 12일입니다. 공고와 검토 결과는 시연용입니다.</p>
            <p>
              ‘통합 업무 시스템 개선 용역’의 정정 전후를 비교한 뒤 검토 서류에서 ‘예시 실적증명서 선택’과
              ‘추가하고 재검토’를 눌러 보세요. 모의 검토가 끝나면 홈의 할 일이 줄어듭니다.
            </p>
            <p>
              파일은 현재 탭의 메모리에만 보관합니다. 실제 문서 분석이나 나라장터 제출은 이루어지지
              않습니다. 민감한 실문서 대신 예시 파일을 사용하세요.
            </p>
            <button
              className="bp-primary"
              onClick={() => go({ page: 'detail', id: 'system', tab: 'changes' })}
            >
              정정 비교 열기
            </button>
          </>
        )}
      </div>
    </dialog>
  )
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash))
  const [notices, setNotices] = useState(initialNotices)
  const [overlay, show] = useState<Overlay>()
  const [menu, setMenu] = useState(false)
  const [compact, setCompact] = useState(false)
  const [alertDot, setAlertDot] = useState(true)
  const [toast, setToast] = useState('')
  const timers = useRef(new Map<string, number>())
  const main = useRef<HTMLElement>(null)
  const selected = notices.find((n) => n.id === route.id)
  const title = navigation.find((n) => n.page === route.page)?.title ?? selected?.title ?? '공고 상세'
  useEffect(() => {
    const jobs = timers.current
    const refresh = () => {
      setRoute(parseRoute(location.hash))
      show(undefined)
      setMenu(false)
    }
    const narrow = window.matchMedia('(max-width: 900px)')
    const closeDrawer = () => setMenu(false)
    narrow.addEventListener('change', closeDrawer)
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false)
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        setMenu(false)
        show('search')
      }
    }
    window.addEventListener('hashchange', refresh)
    window.addEventListener('keydown', keyboard)
    return () => {
      window.removeEventListener('hashchange', refresh)
      narrow.removeEventListener('change', closeDrawer)
      window.removeEventListener('keydown', keyboard)
      jobs.forEach((id) => clearTimeout(id))
    }
  }, [])
  useEffect(() => {
    document.title = title + ' · BidPatch'
    main.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [route.page, route.id, title])
  useEffect(() => {
    if (menu) document.querySelector<HTMLButtonElement>('.bp-brand .bp-mobile')?.focus()
  }, [menu])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(''), 3200)
    return () => clearTimeout(id)
  }, [toast])

  const go: Go = (target) => {
    show(undefined)
    setMenu(false)
    const href = hrefFor(target)
    if (location.hash === href) window.scrollTo(0, 0)
    else location.hash = href
  }
  function update(id: string, transform: (n: Notice) => Notice) {
    setNotices((all) => all.map((n) => (n.id === id ? transform(n) : n)))
  }
  function review(n: Notice, documents: Doc[]) {
    update(n.id, (old) => ({ ...old, documents, phase: 'REVIEWING' }))
    clearTimeout(timers.current.get(n.id))
    timers.current.set(
      n.id,
      window.setTimeout(() => {
        update(n.id, finishReview)
        timers.current.delete(n.id)
        setToast('모의 검토 완료 · ' + n.title)
      }, 1800),
    )
    setToast('모의 검토 중 · 파일은 외부로 전송되지 않습니다.')
  }
  function upload(file: File, replacesDocumentId?: string) {
    if (!selected) return
    if (
      replacesDocumentId &&
      !currentDocs(selected.documents).some((d) => d.id === replacesDocumentId)
    ) {
      setToast('최신 파일을 선택해 주세요.')
      return
    }
    const next = {
      id: crypto.randomUUID(),
      name: file.name,
      size: file.size,
      uploadedAt: demoNow,
      file,
      replacesDocumentId,
    }
    review(selected, [next, ...selected.documents])
  }
  function remove(id: string) {
    if (!selected) return
    review(
      selected,
      selected.documents.filter((d) => d.id !== id),
    )
  }
  function mark(code: string, submitted: boolean) {
    if (!selected || selected.phase !== 'READY' || selected.revision === null) return
    update(selected.id, (n) => setSubmission(n, code, submitted))
    setToast(
      submitted
        ? '직접 표시를 저장했습니다. 실제 제출 여부는 나라장터에서 확인하세요.'
        : '직접 표시를 해제했습니다.',
    )
  }
  function resetWorkspace() {
    timers.current.forEach((timer) => clearTimeout(timer))
    timers.current.clear()
    setNotices(initialNotices)
    setAlertDot(true)
    setToast('데모 계정 전환으로 예시 공고를 초기화했습니다.')
    go({ page: 'home' })
  }
  const view = { notices, route, go, now: demoNow }
  return (
    <div className={'bp-app' + (menu ? ' bp-open' : '') + (compact ? ' bp-compact' : '')}>
      {menu && <button className="bp-backdrop" aria-label="메뉴 닫기" onClick={() => setMenu(false)} />}
      <aside className="bp-sidebar" id="sidebar">
        <div className="bp-brand">
          <button onClick={() => go({ page: 'home' })} title="BidPatch 홈">
            <img src="./mark.svg" alt="" width="33" height="33" />
            <span>BidPatch</span>
          </button>
          <button
            className="bp-mobile bp-square"
            aria-label="사이드바 닫기"
            onClick={() => setMenu(false)}
          >
            <X size={20} />
          </button>
        </div>
        <nav aria-label="주 메뉴">
          {navigation.map(({ page, title: label, Icon }) => (
            <button
              key={page}
              title={label}
              aria-label={label}
              aria-current={
                route.page === page || (page === 'notices' && route.page === 'detail')
                  ? 'page'
                  : undefined
              }
              onClick={() => go({ page })}
            >
              <Icon size={20} />
              <span>{label}</span>
            </button>
          ))}
          <hr />
          <button
            title="공고 가져오기"
            aria-label="공고 가져오기"
            onClick={() => go({ page: 'notices', filter: 'import' })}
          >
            <CloudDownload size={20} />
            <span>공고 가져오기</span>
          </button>
        </nav>
        <div className="bp-side-bottom">
          <button
            className="bp-guide"
            onClick={() => {
              setMenu(false)
              show('help')
            }}
            title="데모 이용 안내"
            aria-label="데모 이용 안내"
          >
            <CircleHelp size={19} />
            <span>데모 이용 안내</span>
          </button>
          <button
            className="bp-fold"
            onClick={() => setCompact(!compact)}
            aria-label={compact ? '메뉴 펼치기' : '메뉴 접기'}
            title={compact ? '메뉴 펼치기' : '메뉴 접기'}
          >
            {compact ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
            <span>메뉴 접기</span>
          </button>
        </div>
      </aside>
      <main className="bp-main" ref={main} tabIndex={-1} inert={menu}>
        <header className="bp-top">
          <button
            className="bp-mobile bp-square"
            onClick={() => setMenu(true)}
            aria-expanded={menu}
            aria-controls="sidebar"
            aria-label="메뉴 열기"
          >
            <Menu size={22} />
          </button>
          {route.page === 'detail' ? (
            <button className="bp-return" onClick={() => go({ page: 'notices' })}>
              <ArrowLeft size={18} /> 내 공고
            </button>
          ) : (
            <h1>{title}</h1>
          )}
          <button className="bp-demo" onClick={() => show('help')} title="데모 이용 안내">
            데모
          </button>
          <div className="bp-actions">
            <span className="bp-date">
              <CalendarDays size={16} />
              2026년 12월 12일 토요일
            </span>
            <button
              className="bp-square"
              aria-label="공고 검색"
              title="공고 검색 (Ctrl+K)"
              onClick={() => show('search')}
            >
              <Search size={21} />
            </button>
            <button
              className="bp-square"
              aria-label="알림"
              title="알림"
              onClick={() => {
                setAlertDot(false)
                show('notifications')
              }}
            >
              <Bell size={21} />
              {alertDot && <i />}
            </button>
            <AccountMenu onSessionChange={resetWorkspace} />
          </div>
        </header>
        {route.page === 'home' ? (
          <Dashboard {...view} />
        ) : route.page === 'detail' ? (
          selected ? (
            <NoticeDetail
              key={selected.id}
              {...view}
              notice={selected}
              upload={upload}
              remove={remove}
              mark={mark}
            />
          ) : (
            <section>
              <h1>공고를 찾을 수 없습니다.</h1>
              <button className="bp-primary" onClick={() => go({ page: 'notices' })}>
                내 공고 보기
              </button>
            </section>
          )
        ) : (
          <Lists key={route.page + (route.filter ?? '')} {...view} />
        )}
      </main>
      {overlay && <Dialog kind={overlay} go={go} notices={notices} close={() => show(undefined)} />}
      {toast && (
        <div role="status" className="bp-toast">
          <Info size={17} />
          {toast}
        </div>
      )}
    </div>
  )
}
