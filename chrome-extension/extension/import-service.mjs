const STORAGE_KEY = 'bidpatch.import-state'
const EMPTY_STATE = { session: null, operations: [] }
const MAX_CANDIDATES = 100
const IMPORT_STATUSES = new Set(['QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED'])
const ITEM_OUTCOMES = new Set(['TRACKED', 'ALREADY_TRACKED', 'SKIPPED_ENDED', 'UNVERIFIED', 'FAILED'])
const SESSION_ACTIONS = new Set(['START_IMPORT', 'PREPARE_RETRY_IMPORT', 'RETRY_IMPORT', 'OPEN_RESULT'])
const PROBLEMS = {
  AUTH_REQUIRED: 'BidPatch에 로그인해 주세요.',
  SESSION_CHANGED: '로그인 정보가 바뀌었습니다. 계정을 확인하고 공고를 다시 선택해 주세요.',
  INVALID_LOGIN: '이메일과 비밀번호를 입력해 주세요.',
  LOGIN_REJECTED: '이메일 또는 비밀번호를 확인해 주세요.',
  NETWORK_ERROR: 'BidPatch 서버에 연결하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.',
  REQUEST_TIMEOUT: '서버의 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.',
  SERVER_BUSY: '서버에서 처리를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  INVALID_RESPONSE: '서버의 처리 결과를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  INVALID_SELECTION: '가져올 공고와 차수를 확인해 주세요.',
  TOO_MANY_CANDIDATES: '한 번에 공고를 최대 100건까지 가져올 수 있습니다. 선택한 공고 수를 줄여 주세요.',
  PRIOR_IMPORT_PENDING: '앞서 보낸 가져오기 요청부터 다시 확인해 주세요.',
  IMPORT_INTERRUPTED: '가져오기 응답을 받기 전에 작업이 중단되었습니다. 다시 시도해 주세요.',
  IMPORT_UNAVAILABLE: '서버에 공고 가져오기 API가 준비되어 있지 않습니다.',
  G2B_NOT_CONFIGURED: '서버에 나라장터 OpenAPI 인증키가 설정되어 있지 않습니다. 서버 설정을 확인해 주세요.',
  IMPORT_FORBIDDEN: '공고를 가져올 권한이 없습니다. BidPatch 계정과 서버 설정을 확인해 주세요.',
  IMPORT_CONFLICT: '가져오기 요청이 서버에 등록된 내용과 충돌합니다. BidPatch에서 등록 내역을 확인해 주세요.',
  IMPORT_REJECTED: '선택한 공고를 가져올 수 없습니다. 공고와 차수를 확인해 주세요.',
  LOGOUT_REJECTED: '서버에서 로그아웃을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  NOTHING_TO_RETRY: '다시 시도할 가져오기 요청이 없습니다.',
  RETRY_PLAN_CHANGED: '다시 시도할 공고가 바뀌었습니다. 새 목록을 확인한 뒤 진행해 주세요.',
  RESULT_UNAVAILABLE: '처음 선택한 공고를 확인할 수 없습니다. 나의투찰내역에서 다시 선택해 주세요.',
  RESULT_PENDING: '공고를 확인하고 있습니다. 잠시 후 결과를 다시 조회해 주세요.',
  RESULT_NOT_FOUND: '이 가져오기 결과를 확인할 수 없습니다. 필요한 공고를 다시 선택해 주세요.',
  RESULT_OPEN_FAILED: '가져오기는 접수되었습니다. 결과 열기를 다시 눌러 주세요.',
  STATE_UNAVAILABLE: '확장 프로그램의 저장 상태를 읽거나 저장하지 못했습니다. 팝업을 다시 열어 주세요.',
  UNKNOWN_MESSAGE: '지원하지 않는 확장 프로그램 요청입니다.',
}

function problem(code) {
  return { code, message: PROBLEMS[code] }
}

function serializeCandidates(candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null

  const selected = new Map()
  for (const candidate of candidates) {
    if (typeof candidate?.noticeNumber !== 'string') return null
    const noticeNumber = candidate.noticeNumber.trim().toUpperCase()
    if (!/^[A-Z0-9-]{1,64}$/u.test(noticeNumber)) return null

    const supplied = candidate.officialRevision
    const officialRevision = normalizeRevision(supplied)
    if (supplied !== undefined && officialRevision === undefined) return null
    if (selected.has(noticeNumber) && selected.get(noticeNumber).officialRevision !== officialRevision) return null
    const entry = officialRevision === undefined ? { noticeNumber } : { noticeNumber, officialRevision }
    selected.set(noticeNumber, entry)
  }
  const entries = [...selected.values()]
  return {
    body: JSON.stringify({ candidates: entries }),
    selectionKey: JSON.stringify([...selected.keys()].sort().map((number) => [number, selected.get(number).officialRevision])),
    candidateCount: entries.length,
  }
}

function normalizeRevision(value) {
  return typeof value === 'string' && /^\d{1,3}$/u.test(value) ? value.padStart(3, '0') : undefined
}

function isPending(operation) {
  return operation?.phase === 'sending' || operation?.phase === 'retryable'
}

function requestCandidates(operation) {
  return JSON.parse(operation.body).candidates
}

function overlappingPending(operations, selection, exceptId) {
  const selected = new Set(requestCandidates(selection).map(({ noticeNumber }) => noticeNumber.toUpperCase()))
  return operations.find((entry) => isPending(entry) && entry.id !== exceptId &&
    requestCandidates(entry).some(({ noticeNumber }) => selected.has(noticeNumber.toUpperCase())))
}

function readUser(user) {
  if (typeof user?.id !== 'string' || !user.id || typeof user.name !== 'string' || typeof user.email !== 'string') return null
  return { id: user.id, name: user.name, email: user.email }
}

function isToken(value) {
  return typeof value === 'string' && /^\S+$/u.test(value)
}

function readAccess(value) {
  if (!isToken(value?.accessToken) || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))) return null
  return { accessToken: value.accessToken, expiresAt: value.expiresAt }
}

function isSuccess(status) {
  return status >= 200 && status < 300
}

function isImportId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value)
}

function resultLookupError(reply, importId) {
  if (reply.error) return reply.error
  if (reply.status === 401) return problem('AUTH_REQUIRED')
  if (reply.status === 403) return problem('IMPORT_FORBIDDEN')
  if (reply.status === 404) return problem('RESULT_NOT_FOUND')
  if ([408, 429].includes(reply.status) || reply.status >= 500) return problem('SERVER_BUSY')
  if (reply.status !== 200 || reply.data?.importId !== importId || !IMPORT_STATUSES.has(reply.data.status)) {
    return problem('INVALID_RESPONSE')
  }
  return null
}

function originalSelection(items) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_CANDIDATES) return null
  // officialRevision can be the revision collected later, never a substitute for the selection.
  if (items.some(item => !item || !Object.hasOwn(item, 'observedRevision') ||
      (item.observedRevision !== null && !normalizeRevision(item.observedRevision)))) return null
  const selection = serializeCandidates(items.map(item => ({
    noticeNumber: item.noticeNumber, officialRevision: item.observedRevision ?? undefined,
  })))
  return selection?.candidateCount === items.length ? selection : null
}

function candidateKey(candidate) {
  return JSON.stringify([candidate.noticeNumber.toUpperCase(), normalizeRevision(candidate.officialRevision)])
}

function retrySelection(operation, result, operations) {
  const { failure, items } = result
  if (!Array.isArray(items)) return undefined
  const candidates = requestCandidates(operation)
  // Spring returns rows in request order. Reuse each matching original candidate.
  if (items.length !== candidates.length ||
      items.some((item, index) => (
        item?.noticeNumber !== candidates[index].noticeNumber.toUpperCase() ||
        !ITEM_OUTCOMES.has(item.outcome) ||
        (item.retryable != null && typeof item.retryable !== 'boolean') ||
        (Object.hasOwn(item, 'observedRevision') &&
          (item.observedRevision === null ? candidates[index].officialRevision !== undefined :
            normalizeRevision(item.observedRevision) === undefined ||
            normalizeRevision(item.observedRevision) !== normalizeRevision(candidates[index].officialRevision)))
      ))) {
    return undefined
  }
  // A later accepted request owns its rows, including when the user selected them manually.
  // A failure there can be handled in that newer request, never in two different batches.
  const covered = new Set()
  const index = operations.findIndex(entry => entry.id === operation.id)
  for (const entry of operations.slice(index + 1)) {
    if (entry.phase !== 'accepted') continue
    for (const row of requestCandidates(entry)) covered.add(candidateKey(row))
  }
  let hasUnverified = false
  const remaining = candidates.filter((candidate, index) => {
    if (covered.has(candidateKey(candidate))) return false
    const item = items[index]
    if (item.outcome === 'UNVERIFIED') {
      hasUnverified = true
      return true
    }
    if (result.status === 'COMPLETED' || item.outcome !== 'FAILED') return false
    // Historical jobs expose only a representative batch failure.
    return item.retryable === true || (item.retryable == null && failure?.retryable === true &&
      typeof failure.code === 'string' && failure.code.length > 0 && item.reasonCode === failure.code)
  })
  return { candidates: remaining, hasUnverified }
}

function readSource(source) {
  if (!Number.isInteger(source?.tabId) || source.tabId < 0 || !isImportId(source.documentId)) return undefined
  return { tabId: source.tabId, documentId: source.documentId }
}

export function createImportService({
  storage,
  operationStorage = storage,
  fetch: fetchImpl = globalThis.fetch,
  openTab,
  settings,
  now = () => Date.now(),
  newKey = () => crypto.randomUUID(),
  newOperationId = () => crypto.randomUUID(),
  timeoutMs = 12_000,
}) {
  const apiBase = new URL(settings.apiBaseUrl)
  apiBase.pathname = apiBase.pathname.replace(/\/?$/u, '/')
  const webBase = new URL(settings.webBaseUrl)
  const operationPrefix = `bidpatch.import-operations:${JSON.stringify([settings.demo === true, apiBase.href])}:`
  let applyingOperationId = null
  let accountGeneration = 0
  let queue = Promise.resolve()
  const pendingCommands = new Map()
  const legacySessionId = crypto.randomUUID()

  async function loadOperations(session, legacy) {
    if (!session) return []
    const storageKey = operationPrefix + session.user.id
    const operations = (await operationStorage.get(storageKey))[storageKey] ?? []
    if (legacy?.userId !== session.user.id || operations.some(({ key }) => key === legacy.key)) return operations
    const selection = serializeCandidates(requestCandidates(legacy))
    return [{ ...legacy, id: 'previous-import', selectionKey: selection?.selectionKey }, ...operations]
  }

  async function load() {
    const saved = (await storage.get(STORAGE_KEY))[STORAGE_KEY]
    const session = currentSession(saved?.session)
    return { session, legacy: saved?.operation, operations: await loadOperations(session, saved?.operation) }
  }

  async function saveSession(session, legacy) {
    await storage.set({ [STORAGE_KEY]: { session, ...(legacy ? { operation: legacy } : {}) } })
  }

  async function saveOperations(userId, operations) {
    await operationStorage.set({ [operationPrefix + userId]: operations })
  }

  async function updateOperation(state, operation, session = state.session) {
    const operations = state.operations.some(({ id }) => id === operation.id)
      ? state.operations.map((entry) => entry.id === operation.id ? operation : entry)
      : [...state.operations, operation]
    // The POST and its durable job history must never get ahead of the saved request key.
    await saveOperations(operation.userId, operations)
    const legacy = state.legacy?.userId === operation.userId ? undefined : state.legacy
    if (session !== state.session || state.legacy?.userId === operation.userId) {
      await saveSession(session, legacy)
    }
    return { session, legacy, operations }
  }

  function currentSession(value) {
    const user = readUser(value?.user)
    const access = readAccess(value)
    const refreshToken = isToken(value?.refreshToken) ? value.refreshToken : null
    if (!user || !access || (!refreshToken && Date.parse(access.expiresAt) <= now())) return null
    return { user, ...access, refreshToken, sessionId: value.sessionId ?? legacySessionId }
  }

  async function stillSignedIn(session) {
    const saved = (await storage.get(STORAGE_KEY))[STORAGE_KEY]
    const current = currentSession(saved?.session)
    return current?.sessionId === session.sessionId && current.user.id === session.user.id
  }

  function resultUrl(importId) {
    const url = new URL(webBase)
    url.hash = `/notices?${new URLSearchParams({ importId })}`
    return url.href
  }

  function response(state, error, operation = state.operations.find(isPending) ?? state.operations.at(-1), retryPlan) {
    const session = currentSession(state.session)
    const interrupted = operation?.phase === 'sending' && operation.id !== applyingOperationId
    return {
      ok: !error,
      state: {
        session: session ? { user: session.user, sessionId: session.sessionId, expiresAt: session.expiresAt } : null,
        operation: operation
          ? {
              phase: interrupted ? 'retryable' : operation.phase,
              candidateCount: operation.candidateCount,
              ...(isPending(operation) ? { operationId: operation.id,
                ...(session ? { candidates: requestCandidates(operation) } : {}) } : {}),
              ...(operation.importId ? { importId: operation.importId } : {}),
              ...(operation.phase === 'accepted' ? { resultUrl: resultUrl(operation.importId) } : {}),
              ...(operation.resultStatus ? { resultStatus: operation.resultStatus } : {}),
              ...(operation.hasUnverified ? { hasUnverified: true } : {}),
              ...(operation.retryExhausted ? { retryExhausted: true } : {}),
              ...(interrupted ? { error: problem('IMPORT_INTERRUPTED') } : operation.error ? { error: operation.error } : {}),
            }
          : null,
      },
      ...(error ? { error } : {}),
      ...(retryPlan ? { retryPlan } : {}),
    }
  }

  async function request(route, { method = 'POST', body, accessToken, key, readJsonOn } = {}) {
    const headers = new Headers({ Accept: 'application/json' })
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
    if (key) headers.set('Idempotency-Key', key)

    const controller = new AbortController()
    let timeout
    try {
      const request = async () => {
        const reply = await fetchImpl(new URL(route, apiBase).href, {
          method, headers, body, signal: controller.signal,
          credentials: 'omit', cache: 'no-store', redirect: 'error',
        })
        const data = readJsonOn?.(reply.status) ? await reply.json().catch(() => null) : null
        return { status: reply.status, data }
      }
      const deadline = new Promise((resolve) => {
        timeout = setTimeout(() => {
          resolve({ error: problem('REQUEST_TIMEOUT') })
          controller.abort()
        }, timeoutMs)
      })
      return await Promise.race([request(), deadline])
    } catch {
      return { error: problem('NETWORK_ERROR') }
    } finally {
      clearTimeout(timeout)
    }
  }

  async function login(state, { email, password }) {
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      return response(state, problem('INVALID_LOGIN'))
    }
    const reply = await request('auth/login', {
      body: JSON.stringify({ email: email.trim(), password }),
      readJsonOn: isSuccess,
    })
    if (reply.error) return response(state, reply.error)
    if (reply.status === 400 || reply.status === 401 || reply.status === 403) return response(state, problem('LOGIN_REJECTED'))
    if (reply.status === 429 || reply.status >= 500) return response(state, problem('SERVER_BUSY'))

    const access = readAccess(reply.data)
    const refreshToken = reply.data?.refreshToken
    if (!access || Date.parse(access.expiresAt) <= now() || !isToken(refreshToken)) {
      return response(state, problem('INVALID_RESPONSE'))
    }

    const profile = await request('users/me', {
      method: 'GET', accessToken: access.accessToken, readJsonOn: isSuccess,
    })
    if (profile.error) return response(state, profile.error)
    if (profile.status === 401 || profile.status === 403) return response(state, problem('AUTH_REQUIRED'))
    if (profile.status === 429 || profile.status >= 500) return response(state, problem('SERVER_BUSY'))
    const user = readUser(profile.data?.user)
    if (!user) return response(state, problem('INVALID_RESPONSE'))

    const session = { user, ...access, refreshToken, sessionId: crypto.randomUUID() }
    let { legacy } = state
    if (legacy && legacy.userId === state.session?.user.id && legacy.userId !== user.id) {
      await saveOperations(state.session.user.id, state.operations)
      legacy = undefined
    }
    const operations = (await loadOperations(session, legacy)).map((entry) => (
      entry.error?.code === 'AUTH_REQUIRED' ? { ...entry, error: undefined } : entry
    ))
    if (legacy?.userId === user.id || operations.some(isPending)) {
      await saveOperations(user.id, operations)
    }
    await saveSession(session, legacy?.userId === user.id ? undefined : legacy)
    return response({ session, operations })
  }

  async function refresh(session) {
    if (!session.refreshToken) return { session: null }
    const reply = await request('auth/refresh', {
      body: JSON.stringify({ refreshToken: session.refreshToken }), readJsonOn: isSuccess,
    })
    if (reply.error) return { session, error: reply.error }
    if ([400, 401, 403].includes(reply.status)) return { session: null }
    if (reply.status === 429 || reply.status >= 500) return { session, error: problem('SERVER_BUSY') }
    const access = readAccess(reply.data)
    if (!access || Date.parse(access.expiresAt) <= now()) return { session, error: problem('INVALID_RESPONSE') }
    return { session: { ...session, ...access } }
  }

  async function withAccess(session, send) {
    if (Date.parse(session.expiresAt) > now()) {
      const reply = await send(session.accessToken)
      if (reply.status !== 401) return { session, reply }
    }

    const renewed = await refresh(session)
    if (renewed.error) return { session, reply: { error: renewed.error } }
    if (!renewed.session) return { session: null, reply: { status: 401 } }
    const reply = await send(renewed.session.accessToken)
    return { session: reply.status === 401 ? null : renewed.session, reply }
  }

  async function logout(state) {
    const { session, legacy } = state
    if (session) {
      const result = await withAccess(session, (accessToken) => request('auth/logout', { accessToken }))
      const { reply } = result
      if (reply.error || (reply.status !== 401 && !isSuccess(reply.status))) {
        const next = { ...state, session: result.session }
        if (result.session !== session) await saveSession(result.session, legacy)
        return response(next, reply.error ?? problem('LOGOUT_REJECTED'))
      }
      if (legacy?.userId === session.user.id) await saveOperations(session.user.id, state.operations)
    }
    await saveSession(null, legacy?.userId === session?.user.id ? undefined : legacy)
    return response(EMPTY_STATE)
  }

  async function openResult(state, importId) {
    const { session } = state
    if (!session) return response(state, problem('AUTH_REQUIRED'))
    const operation = isImportId(importId) && state.operations.find((entry) => entry.importId === importId)
    if (operation?.phase !== 'accepted') {
      return response(state, problem('RESULT_UNAVAILABLE'))
    }
    try {
      await openTab(resultUrl(importId), { source: operation.source, importId, userId: session.user.id })
      return response(state, undefined, operation)
    } catch {
      return response(state, problem('RESULT_OPEN_FAILED'), operation)
    }
  }

  async function markFailure(state, operation, session, error, phase) {
    const failed = { ...operation, phase, error }
    const next = await updateOperation(state, failed, session)
    return response(next, error, failed)
  }

  async function submit(state, operation) {
    const sending = { ...operation, phase: 'sending', error: undefined }
    applyingOperationId = sending.id
    try {
      // Persist the key and serialized body before the request can reach Spring.
      const saved = await updateOperation(state, sending)
      const result = await withAccess(state.session, async (accessToken) => {
        // Persistence and refresh can both yield. Recheck the binding immediately before each POST.
        if (!await stillSignedIn(state.session)) return { error: problem('SESSION_CHANGED') }
        return request('tracked-notice-imports', {
          body: operation.body, accessToken, key: operation.key,
          readJsonOn: (status) => status === 202 || status === 503,
        })
      })
      const { reply, session } = result
      if (reply.error?.code === 'SESSION_CHANGED') {
        // No accepted POST. Restore any earlier uncertain request with its original key.
        await saveOperations(operation.userId, state.operations)
        return response(await load(), reply.error)
      }
      if (reply.error) return await markFailure(saved, sending, session, reply.error, 'retryable')
      if (reply.status === 401) {
        return await markFailure(saved, sending, session, problem('AUTH_REQUIRED'), 'retryable')
      }
      if (reply.status === 503 && reply.data?.code === 'G2B_NOT_CONFIGURED') {
        return await markFailure(saved, sending, session, problem('G2B_NOT_CONFIGURED'), 'failed')
      }
      if (reply.status === 408 || reply.status === 429 || reply.status >= 500) {
        return await markFailure(saved, sending, session, problem('SERVER_BUSY'), 'retryable')
      }
      if (reply.status >= 400) {
        const code = { 403: 'IMPORT_FORBIDDEN', 404: 'IMPORT_UNAVAILABLE', 409: 'IMPORT_CONFLICT' }[reply.status]
        return await markFailure(saved, sending, session, problem(code ?? 'IMPORT_REJECTED'), 'failed')
      }
      const importId = reply.data?.importId
      if (reply.status !== 202 || !isImportId(importId)) {
        return await markFailure(saved, sending, session, problem('INVALID_RESPONSE'), 'retryable')
      }

      // A failed tab open must leave the accepted import available to the popup.
      const accepted = { ...sending, phase: 'accepted', importId }
      const next = await updateOperation(saved, accepted, session)
      return await openResult(next, importId)
    } finally {
      applyingOperationId = null
    }
  }

  async function lookupResult(state, operation, importId = operation.importId) {
    const { reply, session } = await withAccess(state.session, (accessToken) => request(
      `tracked-notice-imports/${encodeURIComponent(importId)}`,
      { method: 'GET', accessToken, readJsonOn: isSuccess },
    ))
    if (!await stillSignedIn(state.session)) {
      return { state: await load(), operation: null, error: problem('SESSION_CHANGED') }
    }
    let error = resultLookupError(reply, importId)
    if (operation && error?.code === 'RESULT_NOT_FOUND') {
      const stale = { ...operation, phase: 'stale', resultStatus: undefined, hasUnverified: false, retryExhausted: true, error }
      return { state: await updateOperation(state, stale, session), operation: stale, error }
    }
    const pending = ['QUEUED', 'RUNNING'].includes(reply.data?.status)
    const recovering = !operation
    if (!error && recovering) {
      // Only the owner's GET can restore a missing selection. Never use the web page's candidates.
      const selection = originalSelection(reply.data.items)
      if (pending) error = problem('RESULT_PENDING')
      else if (!selection) error = problem('RESULT_UNAVAILABLE')
      else operation = { ...selection, id: newOperationId(), userId: session.user.id, importId, phase: 'accepted' }
    }
    const retry = !error && !pending ? retrySelection(operation, reply.data, state.operations) : undefined
    if (!error && !pending && !retry && (recovering || reply.data.items != null)) error = problem('INVALID_RESPONSE')
    if (error) {
      if (session !== state.session) await saveSession(session, state.legacy)
      return { state: { ...state, session }, operation: recovering ? null : operation, error }
    }
    const updated = {
      ...operation, resultStatus: reply.data.status,
      hasUnverified: retry?.hasUnverified, retryExhausted: retry?.candidates.length === 0,
    }
    // Recovered jobs have no trusted local chronology. Preserve all locally submitted rows.
    const next = recovering ? { ...state, operations: [operation, ...state.operations] } : state
    return { state: await updateOperation(next, updated, session), operation: updated, result: reply.data, retry }
  }

  function newOperation(state, selection, source, parent) {
    return {
      ...selection,
      id: newOperationId(),
      key: newKey(),
      userId: state.session.user.id,
      source: readSource(source) ?? parent?.source,
      ...(parent ? { parentId: parent.id } : {}),
    }
  }

  async function start(state, selection, source) {
    if (!selection) return response(state, problem('INVALID_SELECTION'))
    if (selection.candidateCount > MAX_CANDIDATES) return response(state, problem('TOO_MANY_CANDIDATES'))
    if (!state.session) return response(state, problem('AUTH_REQUIRED'))
    const pending = overlappingPending(state.operations, selection)
    if (pending) return response(state, problem('PRIOR_IMPORT_PENDING'), pending)
    const prior = state.operations.findLast((entry) => entry.selectionKey === selection.selectionKey)
    if (prior?.phase === 'accepted') {
      const checked = await lookupResult(state, prior)
      return response(checked.state, checked.error, checked.operation)
    }
    return submit(state, newOperation(state, selection, source))
  }

  async function retryAccepted(state, message, prepare) {
    const { importId } = message
    if (!isImportId(importId)) return response(state, problem('RESULT_UNAVAILABLE'))
    const target = state.operations.find((entry) => entry.importId === importId)
    if (target && target.phase !== 'accepted') return response(state, target.error ?? problem('RESULT_UNAVAILABLE'), target)

    // A parent can have several retries for different rows. Only reuse the exact confirmed selection.
    const approved = prepare ? null : serializeCandidates(message.candidates)
    const child = target && state.operations.findLast((entry) => {
      if (entry.parentId !== target.id) return false
      if (prepare) return isPending(entry)
      return approved && entry.selectionKey === approved.selectionKey && (isPending(entry) || entry.phase === 'accepted')
    })
    if (child?.phase === 'accepted') return response(state, undefined, child)
    let checked = { state, operation: target }
    let candidates
    if (child) {
      candidates = requestCandidates(child)
    } else {
      checked = await lookupResult(state, target, importId)
      if (checked.error) return response(checked.state, checked.error, checked.operation)
      if (['QUEUED', 'RUNNING'].includes(checked.result.status)) {
        return response(checked.state, undefined, checked.operation)
      }
      candidates = checked.retry?.candidates
      if (!candidates) return response(checked.state, problem('INVALID_RESPONSE'), checked.operation)
    }
    const plan = serializeCandidates(candidates)
    if (!plan) return response(checked.state, undefined, checked.operation)
    const retryPlan = { importId, candidates, ...(checked.operation.hasUnverified ? { hasUnverified: true } : {}) }
    if (prepare || !target) return response(checked.state, undefined, checked.operation, retryPlan)
    if (approved?.selectionKey !== plan.selectionKey) {
      return response(checked.state, problem('RETRY_PLAN_CHANGED'), checked.operation, retryPlan)
    }
    const pending = overlappingPending(checked.state.operations, plan, child?.id)
    if (pending) return response(checked.state, problem('PRIOR_IMPORT_PENDING'), pending)
    return submit(checked.state, child ?? newOperation(checked.state, plan, message.source, checked.operation))
  }

  async function retry(state, message) {
    if (!state.session) return response(state, problem('AUTH_REQUIRED'))
    if (message.importId !== undefined) return retryAccepted(state, message, false)
    const operation = state.operations.find((entry) => entry.id === message.operationId && isPending(entry))
    if (operation) return submit(state, operation)
    return response(state, problem('NOTHING_TO_RETRY'))
  }

  async function run(message, selection) {
    const state = await load()
    const matches = state.session && message?.expectedUserId === state.session.user.id &&
      message.expectedSessionId === state.session.sessionId
    if (SESSION_ACTIONS.has(message?.type) && !matches) {
      return response(state, problem(state.session ? 'SESSION_CHANGED' : 'AUTH_REQUIRED'))
    }
    switch (message?.type) {
      case 'GET_STATE': {
        const pinned = matches && isImportId(message.importId)
          ? state.operations.find(entry => entry.importId === message.importId) : undefined
        return response(state, undefined, pinned)
      }
      case 'LOGIN': return login(state, message)
      case 'LOGOUT': return logout(state)
      case 'START_IMPORT': return start(state, selection, message.source)
      case 'PREPARE_RETRY_IMPORT': return state.session ? retryAccepted(state, message, true) : response(state, problem('AUTH_REQUIRED'))
      case 'RETRY_IMPORT': return retry(state, message)
      case 'OPEN_RESULT': return openResult(state, message.importId)
      default: return response(state, problem('UNKNOWN_MESSAGE'))
    }
  }

  function handle(message) {
    const selection = message?.type === 'START_IMPORT' ? serializeCandidates(message.candidates) : null
    const type = message?.type
    if (type === 'LOGIN' || type === 'LOGOUT') accountGeneration += 1
    const command = selection ? `START_IMPORT:${selection.selectionKey}` :
      ['PREPARE_RETRY_IMPORT', 'RETRY_IMPORT', 'OPEN_RESULT'].includes(type)
        ? JSON.stringify([type, message.importId, message.operationId, message.candidates]) : null
    const commandKey = command ? JSON.stringify([accountGeneration, message.expectedUserId, message.expectedSessionId, command]) : null
    if (commandKey && pendingCommands.has(commandKey)) return pendingCommands.get(commandKey)

    const execute = () => run(message, selection).catch(async () => {
      const state = await load().catch(() => EMPTY_STATE)
      return response(state, problem('STATE_UNAVAILABLE'))
    })
    if (message?.type === 'GET_STATE') return execute()

    const result = queue.then(execute).finally(() => pendingCommands.delete(commandKey))
    queue = result.catch(() => {})
    if (commandKey) pendingCommands.set(commandKey, result)
    return result
  }

  return { handle }
}
