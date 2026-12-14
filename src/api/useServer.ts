import { useEffect, useRef, useState } from 'react'
import type { Notice, Route } from '../model'
import type { Session } from './types'
import { api, ApiError, baseUrl, createClient, type Client, webSessionEnabled } from './client'
import { inProgress, loadNotice, summary } from './notices'

const message = (error: unknown) =>
  error instanceof ApiError ? error.message : '서버 응답을 확인하지 못했습니다.'
type SavedView = { key: string; data?: Notice; error?: string }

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
      webSessionEnabled && session
        ? async () => {
            const refreshed = await api.refresh()
            if (refreshed.user.id !== session.user.id) throw new ApiError(401)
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
  const [error, setError] = useState('')
  const [archive, setArchive] = useState<SavedView>()
  const [generation, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const lock = useRef(false)
  const [now, setNow] = useState(() => new Date().toISOString())
  const retry = () => {
    if (!lock.current) refresh((i) => i + 1)
  }
  const { id, versionId, reviewId } = route
  const current = notices?.find((row) => row.id === id)
  const isPast = versionId && versionId !== current?.versionId
  const key = current && (isPast || reviewId) ? JSON.stringify([id, versionId, reviewId]) : ''
  const [retryAction, setRepeat] = useState<{ id: string; run: () => void }>()
  const [mutationError, setMutationError] = useState('')

  useEffect(() => {
    if (!session) return
    const tick = () => {
      if (!webSessionEnabled && Date.parse(session.expiresAt) <= Date.now()) {
        lifetime.abort()
        endSession('로그인이 만료되었습니다. 다시 로그인해 주세요.')
      } else setNow(new Date().toISOString())
    }
    const clock = setInterval(tick, 30000)
    const expiry = webSessionEnabled
      ? undefined
      : setTimeout(tick, Math.min(2147483647, Math.max(0, Date.parse(session.expiresAt) - Date.now())))
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(clock)
      clearTimeout(expiry)
      window.removeEventListener('focus', tick)
    }
  }, [session, endSession, lifetime])

  useEffect(() => {
    if (!session) return
    let stopped = false
    let timer: number
    const active = () => !stopped && !lifetime.signal.aborted
    async function sync() {
      if (!active()) return
      setRefreshing(true)
      try {
        const me = await client.me()
        if (!active()) return
        if (me.user.id !== session?.user.id) {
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
              rows[index] = await loadNotice(client, row.id, excluded(row.id))
            } catch (err) {
              failed = true
              rows[index] = { ...row, phase: 'FAILED', failure: message(err) }
            }
          }
        }
        await Promise.all([worker(), worker()])
        if (!active()) return
        setNotices(rows)
        setError(
          failed ? '일부 공고 정보를 불러오지 못했습니다. 집계에서 빠진 항목이 있을 수 있습니다.' : '',
        )
      } catch (err) {
        if (active()) setError(message(err))
      } finally {
        if (active()) setRefreshing(false)
      }
    }
    timer = window.setTimeout(() => sync(), 0)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [session, generation, client, lifetime, endSession])

  useEffect(() => {
    if (!notices || busy || refreshing || !notices.some(inProgress)) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const next = notices.slice()
      for (const [index, n] of notices.entries()) {
        if (cancelled) return
        if (!inProgress(n)) continue
        try {
          next[index] = await loadNotice(client, n.id, excluded(n.id))
        } catch (err) {
          next[index] = {
            ...n,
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
  }, [notices, busy, refreshing, client, generation])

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

  async function mutate(target: string, action: () => Promise<unknown>, remove = false) {
    if (lock.current || refreshing || !session || lifetime.signal.aborted) return
    lock.current = true
    setBusy(true)
    setMutationError('')
    setRepeat(undefined)
    try {
      await action()
      if (remove) {
        setArchive(undefined)
        setNotices((rows) => rows?.filter((n) => n.id !== target))
      } else {
        try {
          const fresh = await loadNotice(client, target, excluded(target))
          setNotices((rows) => rows?.map((n) => (n.id === target ? fresh : n)))
        } catch (err) {
          setError('변경 내용을 저장했지만 최신 데이터를 가져오지 못했습니다. ' + message(err))
          setNotices((rows) =>
            rows?.map((n) =>
              n.id === target
                ? { ...n, phase: 'FAILED', items: [], units: [], documents: [], failure: message(err) }
                : n,
            ),
          )
        }
      }
    } catch (err) {
      setMutationError(message(err))
      // The closure retains the same file and Idempotency-Key on transport failures.
      if (err instanceof ApiError && (err.status === 0 || err.status >= 500))
        setRepeat({ id: target, run: () => void mutate(target, action, remove) })
      if (err instanceof ApiError && (err.status === 409 || err.status === 404)) refresh((i) => i + 1)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function lookupImport(value: string) {
    const result = await client.importResult(value)
    if (result.status === 'COMPLETED') retry()
    return result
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
      await createClient(baseUrl, session?.accessToken).logout()
      lifetime.abort()
      endSession('')
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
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
  return {
    client,
    user,
    notices: notices ?? [],
    selected,
    now,
    busy: busy || refreshing,
    logout,
    lookupImport,
    retry,
    pending: !notices ? !error : !!key && !selected && !archiveError,
    error: archiveError || error,
    mutationError,
    excluded,
    mutate,
    download,
    dismiss: () => {
      setMutationError('')
      setRepeat(undefined)
    },
    repeat:
      !refreshing && !selected?.historical && retryAction?.id === id ? retryAction?.run : undefined,
    ready,
  }
}
