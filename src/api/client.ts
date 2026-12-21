import { sendFile, type UploadTransfer } from './upload.ts'
import type {
  AccessTokenResponse,
  Candidate,
  Checklist,
  Comparison,
  DocumentDto,
  EmailAction,
  EmailVerificationSent,
  EmailVerificationToken,
  ImportResult,
  MarkAllReadResponse,
  NotificationDto,
  NotificationEmail,
  NotificationPage,
  Page,
  Review,
  Session,
  StartReviewResponse,
  Submission,
  Submissions,
  Tracked,
  UnreadCountResponse,
  User,
  Version,
} from './types.ts'

export const baseUrl = import.meta.env?.VITE_API_BASE_URL?.trim().replace(/\/+$/, '') ?? ''
export const live = Boolean(baseUrl)

function checkAccessToken<T extends AccessTokenResponse>(response: T): T {
  if (!response?.accessToken || !(Date.parse(response.expiresAt) > Date.now())) {
    throw new ApiError(502)
  }
  return response
}

const errors: Record<string, string> = {
  UPLOAD_CANCELLED: '전송 요청을 취소했습니다. 서버에 이미 도착했을 수 있어 서류 목록을 다시 확인합니다.',
  DOCUMENT_NOT_CURRENT: '이미 보완되었거나 삭제된 서류입니다. 최신 파일을 확인해 주세요.',
  CHECKLIST_NOT_READY: '체크리스트가 준비된 후에 실행할 수 있습니다.',
  NO_UPLOADED_DOCUMENTS: '검토할 서류가 없습니다. 먼저 서류를 업로드해 주세요.',
  SUBMISSION_CHANGED: '공고 차수나 제출 상태가 변경됐어요. 최신 내용을 확인해 주세요.',
  OFFICIAL_REVISION_REQUIRED: '공식 차수가 확인되지 않았습니다.',
  RESOURCE_NOT_FOUND: '항목이 삭제되었거나 접근할 수 없습니다.',
  EMAIL_ALREADY_EXISTS: '이미 가입된 이메일입니다. 로그인해 주세요.',
  MAIL_DELIVERY_FAILED: '인증 메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.',
  EMAIL_VERIFICATION_CODE_MISMATCH: '인증코드가 일치하지 않습니다.',
  EMAIL_VERIFICATION_EXPIRED: '인증코드가 만료되었습니다. 인증코드를 다시 받아 주세요.',
  EMAIL_VERIFICATION_ATTEMPTS_EXCEEDED: '인증코드 입력 횟수를 초과했습니다. 인증코드를 다시 받아 주세요.',
  EMAIL_VERIFICATION_REQUIRED: '이메일 인증을 완료해 주세요.',
  IDEMPOTENCY_KEY_CONFLICT: '요청이 중복되었습니다. 처리 결과를 확인해 주세요.',
}
export class ApiError extends Error {
  status: number
  code: string
  /** `Retry-After` 응답 헤더(초). 요청 제한(429)일 때 다시 시도할 수 있는 시간이다. */
  retryAfter?: number
  /** 인증코드 불일치(`EMAIL_VERIFICATION_CODE_MISMATCH`) 시 남은 입력 횟수. */
  remainingAttempts?: number
  constructor(status: number, code = '', login = false) {
    const messages: Record<number, string> = {
      0: '서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.',
      400: '입력한 내용을 확인해 주세요.',
      401: login
        ? '이메일 또는 비밀번호를 확인해 주세요.'
        : '로그인이 만료되었습니다. 다시 로그인해 주세요.',
      403: '이 작업을 수행할 권한이 없습니다.',
      404: errors.RESOURCE_NOT_FOUND,
      409: '현재 상태와 요청이 일치하지 않습니다. 최신 정보를 확인해 주세요.',
      413: '파일이 서버 허용 용량을 초과했습니다.',
      415: '지원하지 않는 파일 형식입니다.',
      429: '요청이 많습니다. 잠시 후 다시 시도해 주세요.',
      502: '서버 응답 형식을 확인해 주세요.',
    }
    super(
      Object.hasOwn(errors, code)
        ? errors[code]
        : (messages[status] ?? '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'),
    )
    this.status = status
    this.code = code
  }
}

const segment = (id: string) => {
  if (!id || id === '.' || id === '..') throw new ApiError(400)
  return encodeURIComponent(id)
}
const emailPath = (id: string) => '/notifications/' + segment(id) + '/email'
const path = (id: string) => '/tracked-notices/' + segment(id)
const json = (data: unknown, method = 'POST'): RequestInit => ({ method, body: JSON.stringify(data) })
const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) search.set(k, v)
  return search.size ? '?' + search : ''
}

export async function collect<T>(load: (cursor?: string) => Promise<Page<T>>) {
  const result: T[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await load(cursor)
    if (!Array.isArray(page?.items)) throw new ApiError(502)
    result.push(...page.items)
    cursor = page.nextCursor ?? undefined
    if (cursor && seen.has(cursor)) throw new ApiError(502)
    if (cursor) seen.add(cursor)
  } while (cursor)
  return result
}

// An authenticated client can refresh its credentials for the same account.
export function createClient(
  base: string,
  token?: string,
  signal?: AbortSignal,
  expire?: () => void,
  renew?: () => Promise<string>,
) {
  let activeToken = token
  let renewal: Promise<string> | undefined

  async function request<T>(
    route: string,
    init: RequestInit & { transfer?: UploadTransfer } = {},
    binary = false,
    webAuth = false,
    retried = false,
  ): Promise<T> {
    if (!base) throw new ApiError(0)
    const headers = new Headers(init.headers)
    headers.set('Accept', binary ? '*/*' : 'application/json')
    if (webAuth) headers.set('X-BidPatch-Client', 'web')
    const requestToken = activeToken
    if (requestToken) headers.set('Authorization', 'Bearer ' + requestToken)
    if (typeof init.body === 'string') headers.set('Content-Type', 'application/json')
    const { transfer, ...requestInit } = init
    const signals: AbortSignal[] = []
    if (transfer) signals.push(transfer.signal)
    else signals.push(AbortSignal.timeout(binary || init.body instanceof FormData ? 90000 : 20000))
    if (signal) signals.push(signal)
    if (init.signal) signals.push(init.signal)
    const options = { ...requestInit, headers, signal: AbortSignal.any(signals) }
    let response: Response
    try {
      response = transfer && init.body instanceof FormData
        ? await sendFile(base + route, headers, init.body, options.signal, transfer.progress)
        : await fetch(base + route, {
            ...options,
            cache: 'no-store',
            credentials: webAuth ? 'include' : 'omit',
            redirect: 'error',
          })
    } catch {
      if (transfer?.signal.aborted) throw new ApiError(499, 'UPLOAD_CANCELLED')
      throw new ApiError(0)
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      const code = body?.error?.code ?? body?.code
      if (response.status === 401 && requestToken && !signal?.aborted) {
        if (renew && code === 'AUTH_REQUIRED' && !retried) {
          try {
            if (requestToken === activeToken) {
              renewal ??= renew().finally(() => {
                renewal = undefined
              })
              activeToken = await renewal
            }
            return request<T>(route, init, binary, webAuth, true)
          } catch (error) {
            if (error instanceof ApiError && error.status === 401) expire?.()
            throw error
          }
        }
        expire?.()
      }
      const error = new ApiError(response.status, code, route === '/auth/login')
      const retryAfter = Number(response.headers.get('Retry-After'))
      if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = retryAfter
      if (Number.isInteger(body?.remainingAttempts)) error.remainingAttempts = body.remainingAttempts
      throw error
    }
    if (response.status === 204) return undefined as T
    if (binary) {
      if (response.headers.get('content-type')?.includes('text/html')) throw new ApiError(502)
      return (await response.blob()) as T
    }
    try {
      return (await response.json()) as T
    } catch {
      throw new ApiError(502)
    }
  }
  return {
    requestEmailVerification: (email: string) =>
      request<EmailVerificationSent>('/auth/email-verifications', json({ email })),
    verifyEmailCode: (email: string, code: string) =>
      request<EmailVerificationToken>('/auth/email-verifications/verify', json({ email, code })),
    signup: (name: string, email: string, password: string, verificationToken: string) =>
      request<{ user: User }>('/auth/signup', json({ name, email, password, verificationToken })),
    login: async (email: string, password: string): Promise<Session> => {
      const tokens = checkAccessToken(
        await request<AccessTokenResponse>('/auth/login', json({ email, password }), false, true),
      )
      const { user } = await createClient(base, tokens.accessToken, signal).me()
      if (!user?.id) throw new ApiError(502)
      return { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt, user }
    },
    refresh: () =>
      request<AccessTokenResponse>('/auth/refresh', { method: 'POST' }, false, true).then(
        checkAccessToken,
      ),
    restoreSession: async (): Promise<Session> => {
      const tokens = checkAccessToken(
        await request<AccessTokenResponse>('/auth/refresh', { method: 'POST' }, false, true),
      )
      const { user } = await createClient(base, tokens.accessToken, signal).me()
      if (!user?.id) throw new ApiError(502)
      return { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt, user }
    },
    me: () => request<{ user: User }>('/users/me'),
    updateNotificationPreferences: (emailNotificationsEnabled: boolean) =>
      request<{ user: User }>(
        '/users/me/notification-preferences',
        json({ emailNotificationsEnabled }, 'PATCH'),
      ),
    logout: () => request<void>('/auth/logout', { method: 'POST' }, false, true),
    importNotices: (candidates: Candidate[], key: string) =>
      request<Pick<ImportResult, 'importId' | 'status'>>('/tracked-notice-imports', {
        ...json({ candidates }),
        headers: { 'Idempotency-Key': key },
      }),
    importResult: (id: string, pollSignal?: AbortSignal) =>
      request<ImportResult>('/tracked-notice-imports/' + segment(id), { signal: pollSignal }),
    notices: (status?: Tracked['status']) =>
      collect((cursor) => request<Page<Tracked>>('/tracked-notices' + query({ status, cursor }))),
    detail: (id: string) => request<Tracked>(path(id)),
    versions: (id: string) =>
      collect((cursor) => request<Page<Version>>(path(id) + '/versions' + query({ cursor }))),
    checklist: (id: string, noticeVersionId: string) =>
      request<Checklist>(path(id) + '/checklist' + query({ noticeVersionId })),
    untrack: (id: string) => request<void>(path(id), { method: 'DELETE' }),
    documents: (id: string) =>
      collect((cursor) => request<Page<DocumentDto>>(path(id) + '/documents' + query({ cursor }))),
    upload: (
      id: string,
      file: File,
      replacesDocumentId: string | undefined,
      key: string,
      transfer?: UploadTransfer,
    ) => {
      const body = new FormData()
      body.append('file', file)
      if (replacesDocumentId) body.append('replacesDocumentId', replacesDocumentId)
      return request<{ document: DocumentDto }>(path(id) + '/documents', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': key },
        transfer,
      })
    },
    remove: (id: string, doc: string) =>
      request<void>(path(id) + '/documents/' + segment(doc), { method: 'DELETE' }),
    download: (id: string, doc: string, signal?: AbortSignal) =>
      request<Blob>(path(id) + '/documents/' + segment(doc) + '/download', { signal }, true),
    attachment: (id: string, version: string, attachment: string, signal?: AbortSignal) =>
      request<Blob>(
        path(id) + '/versions/' + segment(version) + '/attachments/' + segment(attachment) + '/download',
        { signal },
        true,
      ),
    startReview: (id: string) =>
      request<StartReviewResponse>(path(id) + '/review-results', { method: 'POST' }),
    review: async (id: string, noticeVersionId: string, reviewId?: string) => {
      const load = (cursor?: string) =>
        request<Review>(path(id) + '/review-results' + query({ noticeVersionId, reviewId, cursor }))
      const first = await load()
      if (!first.nextCursor) return first
      const history = await collect<Review['history'][number]>(async (cursor) => {
        const r = cursor ? await load(cursor) : first
        return { items: r.history, nextCursor: r.nextCursor }
      })
      return { ...first, history, nextCursor: null }
    },
    changes: (id: string, toVersionId?: string) =>
      collect((cursor) =>
        request<Page<Comparison>>(path(id) + '/changes' + query({ toVersionId, cursor })),
      ),
    submissions: (id: string, noticeVersionId?: string) =>
      request<Submissions>(path(id) + '/submission-statuses' + query({ noticeVersionId })),
    mark: (id: string, unit: string, noticeVersionId: string, markedSubmitted: boolean) =>
      request<Pick<Submissions, 'noticeVersionId' | 'officialRevision'> & { item: Submission }>(
        path(id) + '/submission-statuses/' + segment(unit) + '?requireLatest=true',
        json({ noticeVersionId, markedSubmitted }, 'PUT'),
      ),
    notifications: (params?: { unreadOnly?: boolean; limit?: number; cursor?: string }) =>
      request<NotificationPage>(
        '/notifications' +
          query({
            unreadOnly: params?.unreadOnly ? 'true' : undefined,
            limit: params?.limit ? String(params.limit) : undefined,
            cursor: params?.cursor,
          }),
      ),
    notificationEmail: (id: string) => request<NotificationEmail>(emailPath(id)),
    decideNotificationEmail: (id: string, action: EmailAction, revision: number) =>
      request<NotificationEmail>(emailPath(id), json({ action, revision }, 'PATCH')),
    unreadNotificationCount: () => request<UnreadCountResponse>('/notifications/unread-count'),
    markNotificationRead: (id: string) =>
      request<NotificationDto>('/notifications/' + segment(id) + '/read', { method: 'PATCH' }),
    markAllNotificationsRead: () =>
      request<MarkAllReadResponse>('/notifications/read-all', { method: 'POST' }),
  }
}
export type Client = ReturnType<typeof createClient>
export const api = createClient(baseUrl)
