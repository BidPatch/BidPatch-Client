import { clearRegistration } from './noticeRegistration'
import { useNoticeRegistration } from './useNoticeRegistration'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Notice, Route } from '../model'
import type { Session } from './types'
import { ApiError, baseUrl, createClient, type Client } from './client'
import { inProgress, loadCurrentNotice, loadNotice, summary } from './notices'
import { createReviewFollowUp } from './calendarRefresh'
import { sendDocument, type DocumentUpload, type PendingUpload, type Transfer } from './documentUpload'
import { appNow } from './demoClock'

const message = (error: unknown) =>
  error instanceof ApiError ? error.message : '서버 응답을 확인하지 못했습니다.'
type SavedView = { key: string; data?: Notice; error?: string }
type ChangeKind = 'submission' | 'documents' | 'untrack'
type RetryAction = { id: string; kind: ChangeKind; action: () => Promise<unknown> }

export function saveFile(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name.replace(/[\\/]/g, '_')
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

// Keep old reviews separate: selecting a past version must never change dashboard totals.
export function useServer(
  session: Session | undefined,
  route: Route,
  endSession: (message: string) => void,
) {
  const [lifetime] = useState(() => new AbortController())
  const [client] = useState(() =>
    createClient(
      baseUrl,
      session?.accessToken,
      lifetime.signal,
      () => {
        if (!lifetime.signal.aborted) {
          lifetime.abort()
          endSession('로그인이 만료되었습니다. 다시 로그인해 주세요.')
        }
      },
      session
        ? async () => {
            // Another tab may have replaced the refresh cookie with a different account.
            const refreshed = await createClient(baseUrl, undefined, lifetime.signal).restoreSession()
            if (refreshed.user.id !== session.user.id) {
              clearRegistration()
              throw new ApiError(401)
            }
            return refreshed.accessToken
          }
        : undefined,
    ),
  )
  const [user, setUser] = useState(session?.user)
  const retired = useRef(new Map<string, Set<string>>())
  function excluded(id: string) {
    if (!retired.current.has(id)) retired.current.set(id, new Set())
    return retired.current.get(id)!
  }
  const [notices, setNotices] = useState<Notice[]>()
  const [reviewFollowUp] = useState(createReviewFollowUp)
  const [error, setError] = useState('')
  const [archive, setArchive] = useState<SavedView>()
  const [generation, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const lock = useRef(false)
  // Coalesce requests arriving while a full reload or mutation owns the list.
  const [reloadQueued, setReloadQueued] = useState(false)
  const [listFailed, setListFailed] = useState(false)
  const queueReload = useCallback(() => setReloadQueued(true), [])
  const registration = useNoticeRegistration(
    client, session?.user.id, lifetime.signal, route, queueReload, listFailed,
  )
  useEffect(() => {
    if (reloadQueued && !busy && !refreshing && (notices || error)) {
      setReloadQueued(false)
      refresh((i) => i + 1)
    }
  }, [reloadQueued, busy, refreshing, notices, error])
  const [now, setNow] = useState(appNow)
  const retry = () => {
    if (!lock.current) refresh((i) => i + 1)
  }
  const { id, versionId, reviewId } = route
  const current = notices?.find((row) => row.id === id)
  const isPast = versionId && versionId !== current?.versionId
  const key = current && (isPast || reviewId) ? JSON.stringify([id, versionId, reviewId]) : ''
  const [retryAction, setRepeat] = useState<RetryAction>()
  const [mutationError, setMutationError] = useState('')
  const [transfer, setTransfer] = useState<Transfer>()
  // Owned by this signed-in workspace. Switching tabs or saving an unrelated
  // submission must not drop the original file or its idempotency key.
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([])
  const pendingUpload = !key && route.page === 'detail'
    ? pendingUploads.find((item) => item.request.id === id)
    : undefined

  useEffect(() => {
    if (!session) return
    const tick = () => setNow(appNow())
    const clock = setInterval(tick, 30000)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(clock)
      window.removeEventListener('focus', tick)
    }
  }, [session])

  // Changing the selected calendar day does not count as returning to the dashboard.
  const previousPage = useRef(route.page)
  useEffect(() => {
    const returning = previousPage.current !== 'home'
    previousPage.current = route.page
    if (!session || route.page !== 'home') return
    let resumeTimer: number
    const visible = () => !document.hidden && !lifetime.signal.aborted
    function resume() {
      clearTimeout(resumeTimer)
      if (!visible()) return
      // Returning to a tab can fire both visibilitychange and focus.
      resumeTimer = window.setTimeout(() => {
        if (visible()) queueReload()
      }, 200)
    }
    if (returning) resume()
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      clearTimeout(resumeTimer)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [session, route.page, lifetime, queueReload])

  useEffect(() => {
    if (!session) return
    let stopped = false
    let timer: number
    const active = () => !stopped && !lifetime.signal.aborted
    async function sync() {
      if (!active()) return
      if (lock.current) {
        queueReload()
        return
      }
      setRefreshing(true)
      try {
        const me = await client.me()
        if (!active()) return
        if (me.user.id !== session?.user.id) {
          clearRegistration()
          lifetime.abort()
          endSession('로그인 정보를 다시 확인해 주세요.')
          return
        }
        setUser(me.user)
        const rows = (await client.notices()).map(summary)

        // Bound parallelism, retain all successful notices if one resource fails.
        let failed = false
        let next = 0
        const worker = async () => {
          while (active() && next < rows.length) {
            const index = next++
            const row = rows[index]
            try {
              rows[index] = await loadCurrentNotice(client, row.id, excluded(row.id))
            } catch (err) {
              failed = true
              rows[index] = { ...row, documentLoadState: 'FAILED', phase: 'FAILED', failure: message(err) }
            }
          }
        }
        await Promise.all([worker(), worker()])
        if (!active()) return
        setNotices(rows)
        setPendingUploads((items) => items.filter((item) => rows.some((n) => n.id === item.request.id)))
        setListFailed(false)
        setError(
          failed ? '일부 공고 정보를 불러오지 못했습니다. 집계에서 빠진 항목이 있을 수 있습니다.' : '',
        )
      } catch (err) {
        if (active()) {
          setListFailed(true)
          setNotices((rows) => rows?.map((n) => ({ ...n, documentLoadState: 'FAILED' })))
          setError(message(err))
        }
      } finally {
        if (active()) setRefreshing(false)
      }
    }
    timer = window.setTimeout(() => sync(), 0)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [session, generation, client, lifetime, endSession, queueReload])

  useEffect(() => {
    if (!notices || busy || refreshing ||
      !notices.some((n) => inProgress(n) || reviewFollowUp(n))) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const next = notices.slice()
      for (const [index, n] of notices.entries()) {
        if (cancelled) return
        if (!inProgress(n) && !reviewFollowUp(n, true)) continue
        try {
          next[index] = await loadCurrentNotice(client, n.id, excluded(n.id))
        } catch (err) {
          next[index] = {
            ...n,
            refreshFailed: true,
            documentLoadState: 'FAILED',
            phase: 'FAILED',
            failure: message(err),
            comparisonStatus: 'FAILED',
            checklistStatus: 'FAILED',
          }
          if (!cancelled) setError(message(err))
        }
      }
      if (!cancelled) setNotices(next)
    }, 4000)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [notices, busy, refreshing, client, generation, reviewFollowUp])

  // mutate already reloads once. Only check for late commits twice more while
  // the affected notice is open. Never replay a POST from a timer.
  useEffect(() => {
    if (!pendingUpload || pendingUpload.checks >= 2 || busy || refreshing || !current) return
    let stopped = false
    const timer = setTimeout(async () => {
      try {
        const files = await client.documents(current.id)
        if (stopped) return
        const ids = new Set(current.documents.map((doc) => doc.id))
        if (current.documentLoadState !== 'READY' || files.length !== ids.size ||
          files.some((doc) => !ids.has(doc.id))) queueReload()
      } catch {
        if (stopped) return
        setNotices((rows) => rows?.map((n) => n.id === current.id
          ? { ...n, documentLoadState: 'FAILED' } : n))
      }
      setPendingUploads((items) => items.map((item) => item === pendingUpload
        ? { ...item, checks: item.checks + 1 } : item))
    }, pendingUpload.checks === 0 ? 1000 : 2000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [pendingUpload, busy, refreshing, current, client, queueReload])

  const ready = !!notices
  useEffect(() => {
    if (!session || !key || !id || !ready) return
    let stopped = false
    let timer: number
    const read = async () => {
      try {
        const data = await loadNotice(client, id, excluded(id), versionId, reviewId)
        if (stopped) return
        setArchive({ key, data: { ...data, historical: true } })
        if (inProgress(data)) timer = window.setTimeout(read, 4000)
      } catch (err) {
        if (!stopped) setArchive({ key, error: message(err) })
      }
    }
    timer = window.setTimeout(read, 0)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [key, id, versionId, reviewId, session, client, generation, ready])

  async function mutate(target: string, action: () => Promise<unknown>, kind: ChangeKind = 'submission') {
    if (lock.current || refreshing || !session || lifetime.signal.aborted) return
    if (kind === 'documents' && (target !== current?.id || current.documentLoadState !== 'READY' || key)) return
    lock.current = true
    setBusy(true)
    setMutationError('')
    setRepeat(undefined)
    try {
      await action()
      if (kind === 'untrack') {
        if (registration?.highlightId === target) registration.setInput('')
        setArchive(undefined)
        setPendingUploads((items) => items.filter((item) => item.request.id !== target))
        setNotices((rows) => rows?.filter((n) => n.id !== target))
      } else {
        try {
          const fresh = await loadCurrentNotice(client, target, excluded(target))
          setNotices((rows) => rows?.map((n) => (n.id === target ? fresh : n)))
        } catch (err) {
          setError('최신 공고와 서류 목록을 가져오지 못했습니다. ' + message(err))
          setNotices((rows) =>
            rows?.map((n) =>
              n.id === target
                ? { ...n, refreshFailed: true, documentLoadState: 'FAILED', phase: 'FAILED',
                    items: [], units: [], documents: [], failure: message(err) }
                : n,
            ),
          )
        }
      }
    } catch (err) {
      setMutationError(message(err))
      // Uncertain uploads have their own per-notice recovery path.
      if (err instanceof ApiError && (err.status === 0 || err.status >= 500))
        setRepeat({ id: target, action, kind })
      if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        // A conflicting key or retired replacement cannot be recovered by replay.
        if (kind === 'documents') {
          setPendingUploads((items) => items.filter((item) => item.request.id !== target))
          setNotices((rows) => rows?.map((n) => n.id === target
            ? { ...n, documentLoadState: 'LOADING' } : n))
        }
        refresh((i) => i + 1)
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  function dismissUpload() {
    if (pendingUpload && !lock.current)
      setPendingUploads((items) => items.filter((item) => item !== pendingUpload))
  }

  async function upload(request: DocumentUpload) {
    if (key || current?.id !== request.id || current.documentLoadState !== 'READY' ||
      (pendingUpload && pendingUpload.request !== request) || lock.current || refreshing) return false
    let saved = false
    try {
      await mutate(request.id, async () => {
        const uncertain = await sendDocument(client, request, setTransfer)
        setPendingUploads((items) => {
          const rest = items.filter((item) => item.request.id !== request.id)
          return uncertain ? [...rest, uncertain] : rest
        })
        if (uncertain) {
          setTransfer(undefined)
          return
        }
        if (request.replacesId) excluded(request.id).add(request.replacesId)
        saved = true
      }, 'documents')
      return saved
    } finally {
      setTransfer(undefined)
    }
  }

  async function download(load: (client: Client) => Promise<Blob>, name: string) {
    try {
      const blob = await load(client)
      if (!lifetime.signal.aborted) saveFile(blob, name)
    } catch (err) {
      setMutationError(message(err))
      setRepeat(undefined)
    }
  }
  async function logout() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await client.logout()
      clearRegistration()
      lifetime.abort()
      endSession('')
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearRegistration()
        lifetime.abort()
        endSession('')
      } else {
        setMutationError(message(err))
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const selected = key ? (archive?.key === key ? archive.data : undefined) : current
  const archiveError = key && archive?.key === key ? archive.error : undefined
  const hasInProgress = Boolean(notices?.some(inProgress))
  return {
    client,
    user,
    setUser,
    notices: notices ?? [],
    selected,
    now,
    busy: busy || refreshing,
    hasInProgress,
    queueReload,
    logout,
    registration,
    retry,
    pending: !notices ? !error : !!key && !selected && !archiveError,
    error: archiveError || error,
    mutationError,
    transfer,
    pendingUpload,
    upload,
    dismissUpload,
    excluded,
    mutate,
    download,
    dismiss: () => {
      setMutationError('')
      setRepeat(undefined)
    },
    repeat: retryAction && !refreshing && !busy && !selected?.historical && retryAction.id === id &&
      (retryAction.kind !== 'documents' || (!pendingUpload && selected?.documentLoadState === 'READY'))
      ? () => void mutate(retryAction.id, retryAction.action, retryAction.kind)
      : undefined,
    ready,
  }
}
