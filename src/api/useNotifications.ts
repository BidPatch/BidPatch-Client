import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type Client } from './client'
import { reviewEmail, type EmailDecision } from './notificationEmail'
import type { EmailStatus, NotificationDto } from './types'

const PAGE_LIMIT = 25
const IDLE_POLL_MS = 60_000
const ACTIVE_POLL_MS = 15_000

export interface NotificationsController {
  items: NotificationDto[]
  unreadCount: number
  nextCursor: string | null
  unreadOnly: boolean
  loading: boolean
  loadingMore: boolean
  markingAll: boolean
  error: string
  open: (filterUnread?: boolean) => Promise<void>
  toggleUnreadOnly: () => void
  loadMore: () => Promise<void>
  markRead: (id: string) => Promise<void>
  markAllRead: () => Promise<void>
  email: (item: NotificationDto, decision?: EmailDecision) => ReturnType<typeof reviewEmail>
}

export function useNotifications(
  client: Client,
  active: boolean,
  hasInProgress: boolean,
  onNewNotification: () => void,
): NotificationsController {
  const [items, setItems] = useState<NotificationDto[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [markingAll, setMarkingAll] = useState(false)
  const [error, setError] = useState('')
  const [supported, setSupported] = useState(true)

  const latestSeenRef = useRef<string | null | undefined>(undefined)
  const onNewRef = useRef(onNewNotification)
  useEffect(() => {
    onNewRef.current = onNewNotification
  }, [onNewNotification])

  const pollUnread = useCallback(async () => {
    if (!active || !supported) return
    try {
      const response = await client.unreadNotificationCount()
      setUnreadCount(response.unreadCount)
      const previous = latestSeenRef.current
      latestSeenRef.current = response.latestNotificationId
      if (
        previous !== undefined &&
        response.latestNotificationId !== null &&
        response.latestNotificationId !== previous
      ) {
        onNewRef.current()
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setSupported(false)
      }
    }
  }, [active, supported, client])

  useEffect(() => {
    if (!active) {
      latestSeenRef.current = undefined
      return
    }
    if (!supported) return
    const initial = window.setTimeout(() => {
      void pollUnread()
    }, 0)
    const interval = window.setInterval(
      () => {
        if (document.visibilityState === 'visible') void pollUnread()
      },
      hasInProgress ? ACTIVE_POLL_MS : IDLE_POLL_MS,
    )
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void pollUnread()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [active, supported, hasInProgress, pollUnread])

  const open = useCallback(
    async (filterUnread?: boolean) => {
      if (!active) return
      const targetUnreadOnly = filterUnread ?? unreadOnly
      setLoading(true)
      setError('')
      try {
        const page = await client.notifications({
          unreadOnly: targetUnreadOnly,
          limit: PAGE_LIMIT,
        })
        setItems(page.items)
        setUnreadCount(page.unreadCount)
        setNextCursor(page.nextCursor)
        if (!targetUnreadOnly && page.items.length > 0) {
          latestSeenRef.current = page.items[0].id
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setSupported(false)
          setItems([])
          setUnreadCount(0)
          setNextCursor(null)
        } else {
          setError(err instanceof ApiError ? err.message : '알림을 불러오지 못했습니다.')
        }
      } finally {
        setLoading(false)
      }
    },
    [active, client, unreadOnly],
  )

  const toggleUnreadOnly = useCallback(() => {
    const next = !unreadOnly
    setUnreadOnly(next)
    void open(next)
  }, [unreadOnly, open])

  const loadMore = useCallback(async () => {
    if (!active || !nextCursor || loadingMore) return
    setLoadingMore(true)
    setError('')
    try {
      const page = await client.notifications({
        unreadOnly,
        limit: PAGE_LIMIT,
        cursor: nextCursor,
      })
      setItems((prev) => {
        const seen = new Set(prev.map((row) => row.id))
        return [...prev, ...page.items.filter((row) => !seen.has(row.id))]
      })
      setUnreadCount(page.unreadCount)
      setNextCursor(page.nextCursor)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '추가 알림을 불러오지 못했습니다.')
    } finally {
      setLoadingMore(false)
    }
  }, [active, client, unreadOnly, nextCursor, loadingMore])

  // Keep only the status in the inbox. Reopening while PATCH is in progress
  // must not expose a second pair of decision buttons.
  const emailRequests = useRef(new Map<string, ReturnType<typeof reviewEmail>>())
  const email = useCallback(async (item: NotificationDto, decision?: EmailDecision) => {
    const pending = emailRequests.current.get(item.id)
    if (pending) return pending
    const request = reviewEmail(client, item, decision)
    emailRequests.current.set(item.id, request)
    const updateStatus = (emailStatus: EmailStatus | null) => {
      setItems((prev) => prev.map((row) => row.id === item.id ? { ...row, emailStatus } : row))
    }
    try {
      const result = await request
      updateStatus(result.email.status)
      return result
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) updateStatus(null)
      throw error
    } finally {
      emailRequests.current.delete(item.id)
    }
  }, [client])

  const markRead = useCallback(
    async (id: string) => {
      if (!active) return
      const target = items.find((item) => item.id === id)
      if (!target || target.read) return
      const nowIso = new Date().toISOString()
      setItems((prev) =>
        unreadOnly
          ? prev.filter((item) => item.id !== id)
          : prev.map((item) => (item.id === id ? { ...item, read: true, readAt: nowIso } : item)),
      )
      setUnreadCount((count) => Math.max(0, count - 1))
      try {
        const updated = await client.markNotificationRead(id)
        setItems((prev) =>
          unreadOnly
            ? prev.filter((item) => item.id !== id)
            : prev.map((item) => (item.id === id ? updated : item)),
        )
      } catch {
        // Reconcile state silently on next open/poll.
        void pollUnread()
      }
    },
    [active, client, items, unreadOnly, pollUnread],
  )

  const markAllRead = useCallback(async () => {
    if (!active || markingAll || unreadCount === 0) return
    setMarkingAll(true)
    setError('')
    try {
      const result = await client.markAllNotificationsRead()
      setUnreadCount(0)
      setItems((prev) =>
        unreadOnly
          ? []
          : prev.map((item) => (item.read ? item : { ...item, read: true, readAt: result.readAt })),
      )
      if (unreadOnly) setNextCursor(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '모두 읽음 처리에 실패했습니다.')
    } finally {
      setMarkingAll(false)
    }
  }, [active, client, markingAll, unreadCount, unreadOnly])

  return {
    items: active ? items : [],
    unreadCount: active ? unreadCount : 0,
    nextCursor: active ? nextCursor : null,
    unreadOnly,
    loading: active && loading,
    loadingMore: active && loadingMore,
    markingAll: active && markingAll,
    error: active ? error : '',
    open,
    toggleUnreadOnly,
    loadMore,
    markRead,
    markAllRead,
    email,
  }
}
