import { useCallback, useEffect, useRef, useState } from 'react'
import {
  RefreshCw,
  Menu,
  X,
  ArrowLeft,
  Search,
  Bell,
  Mail,
  ChevronRight,
  ListChecks,
  Files,
  CirclePlus,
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
import { api, ApiError, live } from './api/client'
import type { DocumentUpload } from './api/documentUpload'
import { loadNotice } from './api/notices'
import { saveFile, useServer } from './api/useServer'
import {
  formatNotificationTime,
  notificationBadge,
  notificationRoute,
} from './api/notifications'
import { saveSubmission } from './api/notices'
import { useNotifications, type NotificationsController } from './api/useNotifications'
import type { NotificationDto, Session } from './api/types'
import { emailStatusLabel } from './api/notificationEmail'
import EmailReview from './notifications/EmailReview'
import { createDemo, completeDemo, demoSelection } from './demo'
import AccountMenu, { LoginGate } from './auth/AccountMenu'
import Lists from './lists/Lists'
import NoticeDetail from './detail/NoticeDetail'
import type { Doc, Go, Notice, Route, ViewProps } from './model'
import { dateText, demoNow } from './data'
import {
  currentDocs,
  deleteDocument,
  replaceDocument,
  hrefFor,
  parseRoute,
  setSubmission,
} from './workflow'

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
  help: live ? '이용 안내' : '데모 이용 안내',
}
type Overlay = keyof typeof overlays

function Dialog({
  kind,
  close,
  go,
  notices,
  notifications,
}: {
  kind: Overlay
  close: () => void
  notifications?: NotificationsController
} & Pick<ViewProps, 'go' | 'notices'>) {
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [emailItem, setEmailItem] = useState<NotificationDto>()
  const emailTrigger = useRef<HTMLButtonElement | null>(null)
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
          <h2 id="dialog-heading">{emailItem ? '본인에게 보내는 보완 안내 메일' : overlays[kind]}</h2>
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
        {emailItem && notifications && (
          <EmailReview
            item={emailItem}
            request={notifications.email}
            go={go}
            back={() => {
              setEmailItem(undefined)
              requestAnimationFrame(() => {
                if (emailTrigger.current?.isConnected) emailTrigger.current.focus()
                else ref.current?.querySelector('input')?.focus()
              })
            }}
          />
        )}
        {kind === 'notifications' && live && notifications && (
          <div hidden={Boolean(emailItem)}>
            <div className="bp-notif-bar">
              <label className="bp-notif-filter">
                <input
                  type="checkbox"
                  checked={notifications.unreadOnly}
                  onChange={notifications.toggleUnreadOnly}
                />
                <span>안 읽은 알림만</span>
              </label>
              <button
                type="button"
                className="bp-notif-all"
                disabled={notifications.unreadCount === 0 || notifications.markingAll}
                onClick={() => void notifications.markAllRead()}
              >
                {notifications.markingAll ? '처리 중…' : '모두 읽음'}
              </button>
            </div>
            {notifications.error && (
              <p className="bp-notif-error" role="alert">
                {notifications.error}
              </p>
            )}
            {notifications.loading ? (
              <p>알림을 불러오고 있습니다.</p>
            ) : !notifications.items.length ? (
              <p>
                {notifications.unreadOnly ? '안 읽은 알림이 없습니다.' : '아직 도착한 알림이 없습니다.'}
              </p>
            ) : (
              <div className="bp-notif-list">
                {notifications.items.map((item) => {
                  const badge = notificationBadge(item.type)
                  return (
                    <div key={item.id} className={`bp-notif-row${item.read ? '' : ' bp-notif-unread'}`}>
                      <button
                        type="button"
                        className="bp-result bp-notif-item"
                        onClick={() => {
                          void notifications.markRead(item.id)
                          go(notificationRoute(item, notices))
                        }}
                      >
                        <span className="bp-notif-content">
                          <span className="bp-notif-head">
                            <span className={`bp-notif-tag bp-notif-tag--${badge.tone}`}>
                              {badge.label}
                            </span>
                            <span className="bp-notif-title">{item.title}</span>
                          </span>
                          <small>{item.body}</small>
                          <small className="bp-notif-time">
                            {formatNotificationTime(item.createdAt)}
                          </small>
                        </span>
                        <ChevronRight size={18} />
                      </button>
                      {item.type === 'AUTO_REVIEW_ACTION_REQUIRED' && item.emailStatus &&
                        Object.hasOwn(emailStatusLabel, item.emailStatus) && (
                        <button
                          type="button"
                          className="bp-notif-email"
                          aria-label={`본인에게 보내는 보완 안내 메일 검토 · ${emailStatusLabel[item.emailStatus]} · ${item.body}`}
                          onClick={(event) => {
                            emailTrigger.current = event.currentTarget
                            setEmailItem(item)
                          }}
                        >
                          <span><Mail size={15} /> 메일 검토</span>
                          <small>{emailStatusLabel[item.emailStatus]}</small>
                        </button>
                      )}
                    </div>
                  )
                })}
                {notifications.nextCursor && (
                  <button
                    type="button"
                    className="bp-notif-more"
                    disabled={notifications.loadingMore}
                    onClick={() => void notifications.loadMore()}
                  >
                    {notifications.loadingMore ? '불러오는 중…' : '이전 알림 더 보기'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {kind === 'notifications' && !live && (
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
        {kind === 'help' && live && (
          <>
            <p>나라장터 입찰공고번호를 등록하고 공고별로 제출 요건과 정정 근거를 확인하세요.</p>
            <p>검토 서류는 서버에 전송됩니다. 실제 제출은 나라장터에서 진행한 뒤 직접 표시하세요.</p>
            <button className="bp-primary" onClick={() => go({ page: 'notices', filter: 'import' })}>
              공고 등록
            </button>
          </>
        )}
        {kind === 'help' && !live && (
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
  const [session, setSession] = useState<Session>()
  const [message, setMessage] = useState('')
  const [restoring, setRestoring] = useState(live)
  const restoration = useRef<Promise<Session> | undefined>(undefined)

  useEffect(() => {
    if (!live) return
    let active = true
    restoration.current ??= api.restoreSession()
    void restoration.current
      .then((restored) => {
        if (active) setSession(restored)
      })
      .catch((error) => {
        if (active && !(error instanceof ApiError && error.status === 401)) {
          setMessage('세션을 확인하지 못했습니다. 다시 로그인해 주세요.')
        }
      })
      .finally(() => {
        if (active) setRestoring(false)
      })
    return () => {
      active = false
    }
  }, [])

  const endSession = useCallback((reason: string) => {
    setMessage(reason)
    setSession(undefined)
  }, [])
  if (restoring) return <p role="status">로그인 상태를 확인하고 있어요...</p>
  if (live && !session) return <LoginGate message={message} onLogin={setSession} />
  return <Workspace session={session} endSession={endSession} />
}

function Workspace({
  session,
  endSession,
}: {
  session?: Session
  endSession: (message: string) => void
}) {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash))
  const [demo, setNotices] = useState<Notice[]>(() => (live ? [] : createDemo()))
  const server = useServer(session, route, endSession)
  const notifications = useNotifications(
    server.client,
    live && Boolean(session),
    server.hasInProgress,
    server.queueReload,
  )
  const notices = live ? server.notices : demo
  const [overlay, show] = useState<Overlay>()
  const [menu, setMenu] = useState(false)
  const [compact, setCompact] = useState(false)
  const [alertDot, setAlertDot] = useState(true)
  const { transfer, pendingUpload } = server
  const [toast, setToast] = useState('')
  const timers = useRef(new Map<string, number>())
  const main = useRef<HTMLElement>(null)
  const current = notices.find((n) => n.id === route.id)
  const selected = live
    ? server.selected
    : current && demoSelection(current, route.versionId, route.reviewId)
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
    const sameDetail = target.page === 'detail' && target.id === route.id && !('versionId' in target)
    const href = hrefFor(
      sameDetail ? { ...target, versionId: route.versionId, reviewId: route.reviewId } : target,
    )
    if (location.hash === href && target.page === 'notices' && target.filter === 'import') {
      // Reopen the registration section even when its link is already selected.
      setRoute(parseRoute(href))
    } else if (location.hash === href) window.scrollTo(0, 0)
    else {
      location.hash = href
      setRoute(parseRoute(href))
    }
  }
  function update(id: string, transform: (n: Notice) => Notice) {
    setNotices((all) => all.map((n) => (n.id === id ? transform(n) : n)))
  }
  function review(n: Notice, documents: Doc[]) {
    if (!currentDocs(documents).length) {
      clearTimeout(timers.current.get(n.id))
      update(n.id, (old) => completeDemo({ ...old, documents }))
      setToast('검토할 서류가 없습니다. 이전 검토 기록은 유지됩니다.')
      return
    }
    update(n.id, (old) => ({ ...old, documents, phase: 'REVIEWING' }))
    clearTimeout(timers.current.get(n.id))
    timers.current.set(
      n.id,
      window.setTimeout(() => {
        update(n.id, completeDemo)
        timers.current.delete(n.id)
        setToast('모의 검토 완료 · ' + n.title)
      }, 1800),
    )
    setToast('모의 검토 중 · 파일은 외부로 전송되지 않습니다.')
  }
  const documentsBlocked = live && (selected?.documentLoadState !== 'READY' || !!pendingUpload || server.busy)
  async function sendUpload(request: DocumentUpload) {
    if (await server.upload(request)) setToast('서류가 저장되었습니다.')
  }
  function upload(file: File, replacesDocumentId?: string) {
    if (!selected || selected.historical || documentsBlocked) return
    if (
      replacesDocumentId &&
      !currentDocs(selected.documents).some((d) => d.id === replacesDocumentId)
    ) {
      setToast('최신 파일을 선택해 주세요.')
      return
    }
    if (live) {
      return void sendUpload({ id: selected.id, file, replacesId: replacesDocumentId, key: crypto.randomUUID() })
    }
    const next = {
      id: crypto.randomUUID(),
      name: file.name,
      size: file.size,
      uploadedAt: demoNow,
      file,
      replacesDocumentId,
    }
    review(selected, replaceDocument(selected.documents, next))
  }
  function remove(id: string) {
    if (!selected || selected.historical || documentsBlocked) return
    if (live)
      return void server.mutate(selected.id, async () => {
        await server.client.remove(selected.id, id)
        setToast('서류를 삭제했습니다.')
      }, 'documents')
    review(selected, deleteDocument(selected.documents, id))
  }
  function startReview() {
    if (!live || !selected || selected.historical || documentsBlocked || selected.checklistStatus !== 'READY') return
    return void server.mutate(selected.id, async () => {
      const started = await server.client.startReview(selected.id)
      setToast(
        started.status === 'READY'
          ? '이미 완료된 검토 결과가 있습니다.'
          : '서류 검토를 시작했습니다.',
      )
    }, 'documents')
  }
  function mark(code: string, submitted: boolean) {
    if (
      !selected ||
      selected.historical ||
      !selected.versionId ||
      selected.checklistStatus !== 'READY' ||
      selected.revision === null
    )
      return
    if (live) {
      const { versionId, revision } = selected
      return void server.mutate(selected.id, async () => {
        await saveSubmission(server.client, selected.id, versionId, revision, code, submitted)
        setToast(submitted ? '제출 완료 표시를 저장했습니다.' : '제출 표시를 해제했습니다.')
      })
    }
    update(selected.id, (n) => setSubmission(n, code, submitted))
    setToast(
      submitted
        ? '직접 표시를 저장했습니다. 실제 제출 여부는 나라장터에서 확인하세요.'
        : '직접 표시를 해제했습니다.',
    )
  }
  function untrack() {
    if (!selected || selected.historical) return
    const done = () => {
      if (parseRoute(location.hash).id === selected.id) go({ page: 'notices' })
      setToast('공고 추적을 해제했습니다.')
    }
    if (live)
      return void server.mutate(
        selected.id,
        async () => {
          await server.client.untrack(selected.id)
          done()
        },
        'untrack',
      )
    clearTimeout(timers.current.get(selected.id))
    setNotices((all) => all.filter((n) => n.id !== selected.id))
    done()
  }
  function resetWorkspace() {
    timers.current.forEach((timer) => clearTimeout(timer))
    timers.current.clear()
    setNotices(createDemo())
    setAlertDot(true)
    setToast('데모 계정 전환으로 예시 공고를 초기화했습니다.')
    go({ page: 'home' })
  }
  const view = {
    notices,
    route,
    go,
    now: live ? server.now : demoNow,
    live,
    registration: server.registration,
  }
  const missingResources = route.page === 'detail'
    ? selected?.unavailable ?? []
    : [...new Set(notices.flatMap((n) => n.unavailable ?? []))]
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
            title="공고 등록"
            aria-label="공고 등록"
            onClick={() => go({ page: 'notices', filter: 'import' })}
          >
            <CirclePlus size={20} />
            <span>공고 등록</span>
          </button>
        </nav>
        <div className="bp-side-bottom">
          <button
            className="bp-guide"
            onClick={() => {
              setMenu(false)
              show('help')
            }}
            title={overlays.help}
            aria-label={overlays.help}
          >
            <CircleHelp size={19} />
            <span>{overlays.help}</span>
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
          {!live && (
            <button className="bp-demo" onClick={() => show('help')} title={overlays.help}>
              데모
            </button>
          )}
          <div className="bp-actions">
            <span className="bp-date">
              <CalendarDays size={16} />
              {new Date(view.now).toLocaleDateString('ko-KR', {
                dateStyle: 'full',
                timeZone: 'Asia/Seoul',
              })}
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
                if (live) {
                  void notifications.open()
                } else {
                  setAlertDot(false)
                }
                show('notifications')
              }}
            >
              <Bell size={21} />
              {live
                ? notifications.unreadCount > 0 && (
                    <span className="bp-badge" aria-label={`안 읽은 알림 ${notifications.unreadCount}건`}>
                      {notifications.unreadCount > 99 ? '99+' : notifications.unreadCount}
                    </span>
                  )
                : alertDot && <i />}
            </button>
            {live && (
              <button
                className="bp-square"
                aria-label="새로고침"
                title="서버에서 다시 불러오기"
                disabled={server.busy}
                onClick={server.retry}
              >
                <RefreshCw size={18} />
              </button>
            )}
            <AccountMenu
              session={session && { ...session, user: server.user ?? session.user }}
              onSessionChange={live ? server.logout : resetWorkspace}
              onEmailNotificationsChange={
                live
                  ? async (enabled) => {
                      const { user } = await server.client.updateNotificationPreferences(enabled)
                      server.setUser(user)
                    }
                  : undefined
              }
            />
          </div>
        </header>
        {transfer && (
          <div className="bp-message bp-transfer" role="status">
            <strong>{transfer.name}</strong>
            <progress aria-label="서류 전송률" max={100} value={transfer.phase === 'UPLOADING' ? transfer.percent : 100} />
            {transfer.phase === 'UPLOADING' ? (
              <>
                <span>전송 중 {transfer.percent}%</span>
                <button onClick={transfer.cancel}>전송 취소</button>
              </>
            ) : (
              <span>{transfer.phase === 'CONFIRMING' ? '전송 완료 · 서버 확인 중' : '저장 완료 · 목록 갱신 중'}</span>
            )}
          </div>
        )}
        {pendingUpload && !transfer && (
          <div className="bp-message bp-upload-recovery" role="alert">
            <strong>{pendingUpload.request.file.name} · 저장 결과 미확인</strong>
            <span>
              {pendingUpload.cancelled && '전송 요청을 취소했습니다. '}
              서버에 이미 저장됐을 수 있어요. 목록을 확인하고, 파일이 없으면 같은 요청으로 다시 전송하세요.
              확인을 종료하면 이 요청을 다시 시도할 수 없어요.
            </span>
            <button disabled={server.busy} onClick={server.retry}>목록 다시 확인</button>
            <button disabled={server.busy || selected?.documentLoadState !== 'READY'}
              onClick={() => void sendUpload(pendingUpload.request)}>같은 요청 다시 시도</button>
            <button disabled={server.busy} onClick={server.dismissUpload}>확인 종료</button>
          </div>
        )}
        {live && server.mutationError && (
          <div className="bp-message" role="alert">
            {server.mutationError}
            {server.repeat && <button onClick={server.repeat}>
              {pendingUpload ? '실패한 작업 다시 시도' : '같은 요청 다시 시도'}
            </button>}
            <button onClick={server.dismiss}>닫기</button>
          </div>
        )}
        {live && server.error && (
          <div className="bp-message" role="alert">
            {server.error}
            <button onClick={server.retry}>다시 불러오기</button>
          </div>
        )}
        {live && !server.error && route.page !== 'home' && missingResources.length > 0 && (
          <div className="bp-message" role="status">
            {missingResources.join('·')} 정보를 불러오지 못해 일부 항목이 표시되지 않습니다.
            <button disabled={server.busy} onClick={server.retry}>다시 불러오기</button>
          </div>
        )}
        {live && server.pending ? (
          <div className="bp-message" role="status">
            공고 정보를 불러오고 있습니다.
          </div>
        ) : live && !server.ready ? null : route.page === 'home' ? (
          <Dashboard {...view} />
        ) : route.page === 'detail' ? (
          selected ? (
            <NoticeDetail
              key={JSON.stringify([selected.id, selected.versionId, selected.reviewId])}
              {...view}
              notice={selected}
              busy={live && server.busy}
              documentPending={!!pendingUpload}
              reloadDocuments={live ? server.retry : undefined}
              untrack={untrack}
              selectVersion={(id, reviewId) =>
                go({
                  ...route,
                  itemId: undefined,
                  versionId: id === current?.versionId && !reviewId ? undefined : id,
                  reviewId,
                })
              }
              download={(doc) => {
                if (live)
                  void server.download((client) => client.download(selected.id, doc.id), doc.name)
                else if (doc.file) saveFile(doc.file, doc.name)
              }}
              attachment={
                live
                  ? (id, name, version) =>
                      void server.download((client) => client.attachment(selected.id, version, id), name)
                  : undefined
              }
              loadPrevious={async (version) =>
                live
                  ? loadNotice(server.client, selected.id, server.excluded(selected.id), version)
                  : current && demoSelection(current, version)
              }
              readPdf={async ({ doc, attachmentId, versionId }, signal) => {
                if (!live && doc?.file) return doc.file
                if (live && doc) return server.client.download(selected.id, doc.id, signal)
                if (live && versionId && attachmentId)
                  return server.client.attachment(selected.id, versionId, attachmentId, signal)
                throw new ApiError(404)
              }}
              upload={upload}
              remove={remove}
              startReview={live ? startReview : undefined}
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
          <Lists key={route.page} {...view} />
        )}
      </main>
      {overlay && (
        <Dialog
          kind={overlay}
          go={go}
          notices={notices}
          notifications={live ? notifications : undefined}
          close={() => show(undefined)}
        />
      )}
      {toast && (
        <div role="status" className="bp-toast">
          <Info size={17} />
          {toast}
        </div>
      )}
    </div>
  )
}
