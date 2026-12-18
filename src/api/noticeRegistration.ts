import { ApiError, type Client } from './client.ts'
import type { Candidate, ImportItem, ImportResult } from './types.ts'

export function parseNoticeNumber(raw: string): Candidate | null {
  const text = raw.trim()
  if (!/^[A-Za-z0-9-]{1,64}$/.test(text) || !/[A-Za-z0-9]/.test(text)) return null
  const number = text.toUpperCase()
  const match = /^(R\d{2}BK\d{8})-(\d{3})$/.exec(number)
  return match ? { noticeNumber: match[1], officialRevision: match[2] } : { noticeNumber: number }
}

const field = 'bidpatch.notice-registration.v1'
type Attempt = { userId: string; candidate: Candidate; key: string; importId?: string }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Source = Pick<Client, 'importNotices' | 'importResult'>
type Snapshot = {
  input: string
  pending: boolean
  locked: boolean
  message: string
  action?: string
  canEndLookup?: boolean
  suggestedNumber?: string
  result?: ImportResult
  highlightId?: string
}
const idle = { input: '', pending: false, locked: false, message: '' }
const checking = '최신 차수와 공고 원문을 확인하고 있어요.'
const unknown = '접수 여부를 확인하지 못했어요. 같은 요청으로 접수를 확인해 주세요.'
const invalid = '등록 결과를 확인할 수 없어요. 상태를 다시 확인해 주세요.'
const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)
const display = (c: Candidate) => [c.noticeNumber, c.officialRevision].filter(Boolean).join('-')

export function tabStorage(): Store | undefined {
  try {
    return window.sessionStorage
  } catch {
    return undefined
  }
}

export function clearRegistration(store = tabStorage()) {
  try {
    store?.removeItem(field)
  } catch {
    // Browsers can deny storage even after an earlier successful write.
  }
}

function remember(store: Store | undefined, attempt: Attempt) {
  try {
    store?.setItem(field, JSON.stringify(attempt))
  } catch {
    // Continue with the in-memory key for this page's lifetime.
  }
}

// Rebuild the exact allowed payload, never replay arbitrary JSON from storage.
function restore(store: Store | undefined, userId: string): Attempt | undefined {
  try {
    const saved = store?.getItem(field)
    if (!saved) return
    const { userId: owner, candidate: c, key, importId } = JSON.parse(saved)
    if (owner === userId && typeof c?.noticeNumber === 'string' &&
        typeof key === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key) &&
        (importId === undefined || validId(importId))) {
      const candidate = parseNoticeNumber(display(c))
      if (candidate && candidate.noticeNumber === c.noticeNumber && candidate.officialRevision === c.officialRevision)
        return { userId, key, candidate, importId }
    }
  } catch {
    // Ignore corrupt or inaccessible data.
  }
  clearRegistration(store)
}

function validItem(item: ImportItem) {
  if (typeof item?.noticeNumber !== 'string' || !parseNoticeNumber(item.noticeNumber)) return false
  if (item.trackedNoticeId != null && !validId(item.trackedNoticeId)) return false
  if (item.reasonCode != null && typeof item.reasonCode !== 'string') return false
  for (const rev of [item.confirmedRevision, item.collectedRevision, item.officialRevision, item.observedRevision]) {
    if (rev != null && typeof rev !== 'string') return false
  }
  if (item.outcome === 'TRACKED' || item.outcome === 'ALREADY_TRACKED') return !!item.trackedNoticeId
  // A resumed lookup can end after the server has already created the tracking row.
  return item.outcome === 'UNVERIFIED' || item.outcome === 'SKIPPED_ENDED' || item.outcome === 'FAILED'
}

function validFinal({ items, status, failure }: ImportResult, candidate?: Candidate) {
  if (!Array.isArray(items) || !items.length || !items.every(validItem)) return false
  if (candidate && (items.length !== 1 || items[0].noticeNumber !== candidate.noticeNumber)) return false
  if (failure?.retryable != null && typeof failure.retryable !== 'boolean') return false
  const failed = items.filter((item) => item.outcome === 'FAILED').length
  if (failed === 0) return status === 'COMPLETED' && !failure
  return status === (failed === items.length ? 'FAILED' : 'PARTIAL_FAILED')
}

function errorMessage(error: unknown, receipt: boolean) {
  if (error instanceof ApiError) {
    if (['G2B_NOT_CONFIGURED', 'AUTHENTICATION_FAILED', 'CONFIGURATION_REQUIRED'].includes(error.code))
      return '나라장터 연동 설정을 확인해야 해요. 운영 담당자에게 문의해 주세요.'
    if (error.status === 400 || error.status === 422) return receipt ? '접수 정보를 확인해 주세요.' : '입찰공고번호를 확인해 주세요.'
    if (error.status === 403) return '이 계정으로 접근할 수 없어요. 로그인 계정을 확인해 주세요.'
    if (error.status === 404) return receipt ? '접수 내역을 찾지 못했어요. 계정과 내 공고를 확인해 주세요.' : '등록 경로를 찾지 못했어요. 운영 담당자에게 문의해 주세요.'
    if (error.status === 409) return '기존 요청 정보와 일치하지 않아요. 내 공고를 확인해 주세요.'
    if (error.status === 401 || error.status === 429) return error.message
  }
  return receipt ? '접수됐어요. 결과를 다시 확인해 주세요.' : unknown
}

// One live registration per signed-in tab. Historical links use a separate read-only
// reader so they can never replace, resubmit or clear a pending registration.
export function createRegistration({
  client, userId, signal, onRefresh, historyId, store = tabStorage(),
}: {
  client: Source
  userId: string
  signal: AbortSignal
  onRefresh: () => void
  historyId?: string
  store?: Store
}) {
  let snapshot: Snapshot = idle
  const listeners = new Set<() => void>()
  let attempt: Attempt | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let reader: AbortController | undefined
  let sequence = 0
  let mounted = false
  const active = (seq: number) => mounted && !signal.aborted && sequence === seq
  function publish(update: Partial<Snapshot>) {
    snapshot = { ...idle, input: snapshot.input, suggestedNumber: snapshot.suggestedNumber, ...update }
    listeners.forEach((listener) => listener())
  }
  function stopReading() {
    clearTimeout(timer)
    clearTimeout(deadline)
    reader?.abort()
    reader = undefined
  }
  function stop() {
    mounted = false
    sequence++
    stopReading()
  }
  function pause(message: string, received: boolean, canEndLookup = false) {
    stopReading()
    publish({ locked: true, message, canEndLookup, action: received ? '상태 다시 확인' : '접수 다시 확인' })
  }
  async function read(id: string, seq: number, until: number, count = 0) {
    if (!active(seq)) return
    if (Date.now() >= until) return timeout()
    let result: ImportResult
    try {
      result = await client.importResult(id, reader?.signal)
    } catch (err) {
      if (active(seq)) {
        const missing = err instanceof ApiError && [400, 403, 404].includes(err.status)
        pause(errorMessage(err, true), true, missing)
      }
      return
    }
    if (!active(seq)) return
    if (result?.importId !== id) return pause(invalid, true, true)
    if (result.status === 'QUEUED' || result.status === 'RUNNING') {
      const delay = Math.min([2000, 4000][count] ?? 5000, until - Date.now())
      timer = setTimeout(() => void read(id, seq, until, count + 1), Math.max(delay, 0))
      return
    }
    if (!validFinal(result, attempt?.candidate)) return pause(invalid, true, true)
    stopReading()
    if (!historyId) clearRegistration(store)
    const tracked = result.items!.find((item) => item.trackedNoticeId)
    publish({ result, highlightId: historyId ? undefined : tracked?.trackedNoticeId ?? undefined })
    if (tracked && (!historyId || count > 0)) onRefresh()
  }
  function timeout() {
    sequence++
    pause('처리가 계속되고 있어요. 잠시 후 상태를 다시 확인해 주세요.', true)
  }
  function poll(id: string) {
    const seq = ++sequence
    reader = new AbortController()
    deadline = setTimeout(timeout, 60000)
    publish({ pending: true, locked: true, message: checking })
    void read(id, seq, Date.now() + 60000)
  }
  async function post(current: Attempt) {
    const seq = ++sequence
    remember(store, current)
    publish({ input: display(current.candidate), pending: true, locked: true, message: '공고 등록을 접수하고 있어요.' })
    try {
      const receipt = await client.importNotices([current.candidate], current.key)
      if (!active(seq)) return
      if (!validId(receipt?.importId)) return pause(unknown, false)
      current.importId = receipt.importId
      remember(store, current)
      poll(receipt.importId)
    } catch (err) {
      if (!active(seq)) return
      const message = errorMessage(err, false)
      if (err instanceof ApiError && ([400, 403, 404, 409, 422].includes(err.status) ||
          ['G2B_NOT_CONFIGURED', 'AUTHENTICATION_FAILED', 'CONFIGURATION_REQUIRED'].includes(err.code))) {
        clearRegistration(store)
        attempt = undefined
        publish({ message })
      } else pause(message, false)
    }
  }
  function submit() {
    if (historyId || snapshot.locked || !active(sequence)) return
    const candidate = parseNoticeNumber(snapshot.input)
    if (!candidate) return
    attempt = { userId, candidate, key: crypto.randomUUID() }
    void post(attempt)
  }
  function start() {
    mounted = true
    signal.addEventListener('abort', stop, { once: true })
    if (!historyId) attempt = restore(store, userId)
    const id = historyId ?? attempt?.importId
    if (attempt) publish({ input: display(attempt.candidate) })
    if (id) {
      if (validId(id)) {
        publish({ pending: true, locked: true, message: checking })
        // StrictMode may disconnect and reconnect before the first tick.
        const seq = sequence
        timer = setTimeout(() => { if (active(seq)) poll(id) }, 0)
      } else publish({ message: '접수 정보가 올바르지 않아요.' })
    } else if (attempt) pause(unknown, false)
    return () => {
      signal.removeEventListener('abort', stop)
      stop()
    }
  }
  return {
    start,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    prefill(number?: string) {
      if (historyId || !active(sequence)) return
      const value = number && parseNoticeNumber(number) ? number : undefined
      // A link to another notice must never replace a pending request or its result.
      if (value && !snapshot.locked) {
        publish({ input: value, suggestedNumber: undefined })
      } else {
        const suggestedNumber = value !== snapshot.input ? value : undefined
        if (snapshot.suggestedNumber !== suggestedNumber) publish({ ...snapshot, suggestedNumber })
      }
    },
    setInput(value: string) {
      if (!historyId && !snapshot.locked && active(sequence)) publish({ input: value, suggestedNumber: undefined })
    },
    submit,
    recover() {
      if (!active(sequence) || !snapshot.action || snapshot.pending) return
      const id = historyId ?? attempt?.importId
      if (id) poll(id)
      else if (attempt) void post(attempt)
    },
    endLookup() {
      // Only give up a missing or malformed receipt on explicit user action.
      // This neither cancels the server job nor retries the registration.
      if (!active(sequence) || historyId || !snapshot.canEndLookup) return
      clearRegistration(store)
      attempt = undefined
      publish({ input: '' })
    },
    retryItem(item: ImportItem) {
      if (snapshot.result?.failure?.retryable && item.outcome === 'FAILED' &&
          snapshot.result.items?.includes(item) && attempt?.candidate.noticeNumber === item.noticeNumber) submit()
    },
  }
}
