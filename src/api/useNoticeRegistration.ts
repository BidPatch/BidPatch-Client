import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { Route } from '../model'
import type { Client } from './client'
import type { ImportItem, ImportResult } from './types'
import { createRegistration } from './noticeRegistration'

export type NoticeRegistration = {
  input: string
  setInput: (value: string) => void
  submit: () => void
  pending: boolean
  locked: boolean
  message: string
  action?: string
  recover: () => void
  endLookup?: () => void
  suggestedNumber?: string
  result?: ImportResult
  readOnly: boolean
  highlightId?: string
  listError: boolean
  refresh: () => void
  retryItem: (item: ImportItem) => void
}

export function useNoticeRegistration(
  client: Client,
  userId: string | undefined,
  signal: AbortSignal,
  route: Route,
  refresh: () => void,
  listError: boolean,
): NoticeRegistration | undefined {
  const registration = useMemo(
    () => createRegistration({ client, userId: userId ?? '', signal, onRefresh: refresh }),
    [client, userId, signal, refresh],
  )
  const historyId = route.importId
  const historical = useMemo(
    () => historyId && userId
      ? createRegistration({ client, userId, signal, onRefresh: refresh, historyId })
      : undefined,
    [client, userId, signal, refresh, historyId],
  )
  useEffect(() => userId ? registration.start() : undefined, [registration, userId])
  useEffect(() => historical?.start(), [historical])
  const number = route.noticeNumber
  useEffect(() => {
    if (userId) registration.prefill(historyId ? undefined : number)
  }, [userId, number, historyId, registration])

  const current = historical ?? registration
  const snapshot = useSyncExternalStore(current.subscribe, current.getSnapshot, current.getSnapshot)
  if (!userId) return
  return {
    ...snapshot,
    readOnly: !!historical,
    setInput: current.setInput,
    submit: current.submit,
    recover: current.recover,
    endLookup: !historical && snapshot.canEndLookup ? current.endLookup : undefined,
    retryItem: current.retryItem,
    refresh,
    listError: listError && !!snapshot.result?.items?.some((item) => item.trackedNoticeId),
  }
}
