const STORAGE_KEY = 'bidpatch.import-state'
const EMPTY_STATE = { session: null, operation: null }
const PROBLEMS = {
  AUTH_REQUIRED: 'BidPatch에 로그인해 주세요.',
  INVALID_LOGIN: '이메일과 비밀번호를 입력해 주세요.',
  LOGIN_REJECTED: '이메일 또는 비밀번호를 확인해 주세요.',
  NETWORK_ERROR: 'BidPatch 서버에 연결하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.',
  REQUEST_TIMEOUT: '서버의 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.',
  SERVER_BUSY: '서버에서 처리를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  INVALID_RESPONSE: '서버의 처리 결과를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  INVALID_SELECTION: '가져올 공고와 차수를 확인해 주세요.',
  PRIOR_IMPORT_PENDING: '앞서 보낸 가져오기 요청부터 다시 확인해 주세요.',
  IMPORT_INTERRUPTED: '가져오기 응답을 받기 전에 작업이 중단되었습니다. 다시 시도해 주세요.',
  IMPORT_UNAVAILABLE: '서버에 공고 가져오기 API가 준비되어 있지 않습니다.',
  IMPORT_FORBIDDEN: '공고를 가져올 권한이 없습니다. BidPatch 계정과 서버 설정을 확인해 주세요.',
  IMPORT_CONFLICT: '가져오기 요청이 서버에 등록된 내용과 충돌합니다. BidPatch에서 등록 내역을 확인해 주세요.',
  IMPORT_REJECTED: '선택한 공고를 가져올 수 없습니다. 공고와 차수를 확인해 주세요.',
  LOGOUT_REJECTED: '서버에서 로그아웃을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  NOTHING_TO_RETRY: '다시 시도할 가져오기 요청이 없습니다.',
  RESULT_UNAVAILABLE: '아직 열 수 있는 가져오기 결과가 없습니다.',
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
    const noticeNumber = candidate.noticeNumber.trim()
    if (!noticeNumber || /\s|[\x00-\x1f\x7f]/u.test(noticeNumber)) return null

    const officialRevision = candidate.officialRevision
    if (officialRevision !== undefined && (typeof officialRevision !== 'string' || !/^\d+$/u.test(officialRevision))) {
      return null
    }
    const entry = officialRevision === undefined ? { noticeNumber } : { noticeNumber, officialRevision }
    selected.set(JSON.stringify(entry), entry)
  }
  return { body: JSON.stringify({ candidates: [...selected.values()] }), candidateCount: selected.size }
}

function isPending(operation) {
  return operation?.phase === 'sending' || operation?.phase === 'retryable'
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
  return typeof value === 'string' && value.length > 0 && value !== '.' && value !== '..' && !/\s|[\x00-\x1f\x7f]/u.test(value)
}

export function createImportService({
  storage,
  fetch: fetchImpl = globalThis.fetch,
  openTab,
  settings,
  now = () => Date.now(),
  newKey = () => crypto.randomUUID(),
  timeoutMs = 12_000,
}) {
  const apiBase = new URL(settings.apiBaseUrl)
  apiBase.pathname = apiBase.pathname.replace(/\/?$/u, '/')
  const webBase = new URL(settings.webBaseUrl)
  let applyingImport = false
  let queue = Promise.resolve()
  const pendingCommands = new Map()

  async function load() {
    return (await storage.get(STORAGE_KEY))[STORAGE_KEY] ?? EMPTY_STATE
  }

  async function save(state) {
    await storage.set({ [STORAGE_KEY]: state })
  }

  function currentSession(value) {
    const user = readUser(value?.user)
    const access = readAccess(value)
    const refreshToken = isToken(value?.refreshToken) ? value.refreshToken : null
    if (!user || !access || (!refreshToken && Date.parse(access.expiresAt) <= now())) return null
    return { user, ...access, refreshToken }
  }

  function response(state, error) {
    const session = currentSession(state.session)
    const operation = state.operation
    const interrupted = operation?.phase === 'sending' && !applyingImport
    return {
      ok: !error,
      state: {
        session: session ? { user: session.user, expiresAt: session.expiresAt } : null,
        operation: operation
          ? {
              phase: interrupted ? 'retryable' : operation.phase,
              candidateCount: operation.candidateCount,
              ...(operation.importId ? { importId: operation.importId, resultUrl: operation.resultUrl } : {}),
              ...(interrupted ? { error: problem('IMPORT_INTERRUPTED') } : operation.error ? { error: operation.error } : {}),
            }
          : null,
      },
      ...(error ? { error } : {}),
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

    const session = { user, ...access, refreshToken }
    const savedOperation = state.operation?.userId === session.user.id ? state.operation : null
    const operation = savedOperation?.error?.code === 'AUTH_REQUIRED' ? { ...savedOperation, error: undefined } : savedOperation
    const next = { session, operation }
    await save(next)
    return response(next)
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
    const session = currentSession(state.session)
    if (session) {
      const result = await withAccess(session, (accessToken) => request('auth/logout', { accessToken }))
      const { reply } = result
      if (reply.error || (reply.status !== 401 && !isSuccess(reply.status))) {
        const next = { ...state, session: result.session }
        if (result.session !== session) await save(next)
        return response(next, reply.error ?? problem('LOGOUT_REJECTED'))
      }
    }
    await save(EMPTY_STATE)
    return response(EMPTY_STATE)
  }

  async function openResult(state) {
    const session = currentSession(state.session)
    if (!session) return response(state, problem('AUTH_REQUIRED'))
    const operation = state.operation
    if (operation?.userId !== session.user.id || operation.phase !== 'accepted') {
      return response(state, problem('RESULT_UNAVAILABLE'))
    }
    try {
      await openTab(operation.resultUrl)
      return response(state)
    } catch {
      return response(state, problem('RESULT_OPEN_FAILED'))
    }
  }

  async function failure(state, error, { retryable, unauthenticated = false }) {
    const next = {
      session: unauthenticated ? null : state.session,
      operation: { ...state.operation, phase: retryable ? 'retryable' : 'failed', error },
    }
    await save(next)
    return response(next, error)
  }

  async function submit(operation, session) {
    const sending = {
      session,
      operation: { ...operation, phase: 'sending', error: undefined },
    }
    applyingImport = true
    try {
      // Persist the key and serialized body before the request can reach Spring.
      await save(sending)
      const result = await withAccess(session, (accessToken) => request('tracked-notice-imports', {
        body: operation.body, accessToken, key: operation.key,
        readJsonOn: (status) => status === 202,
      }))
      sending.session = result.session
      const { reply } = result
      if (reply.error) return await failure(sending, reply.error, { retryable: true })
      if (reply.status === 401) {
        return await failure(sending, problem('AUTH_REQUIRED'), { retryable: true, unauthenticated: true })
      }
      if (reply.status === 408 || reply.status === 429 || reply.status >= 500) {
        return await failure(sending, problem('SERVER_BUSY'), { retryable: true })
      }
      if (reply.status >= 400) {
        const code = { 403: 'IMPORT_FORBIDDEN', 404: 'IMPORT_UNAVAILABLE', 409: 'IMPORT_CONFLICT' }[reply.status]
        return await failure(sending, problem(code ?? 'IMPORT_REJECTED'), { retryable: false })
      }
      const importId = reply.data?.importId
      if (reply.status !== 202 || !isImportId(importId)) {
        return await failure(sending, problem('INVALID_RESPONSE'), { retryable: true })
      }

      const resultUrl = new URL(webBase)
      resultUrl.hash = `/notices?${new URLSearchParams({ importId })}`
      const accepted = {
        session: sending.session,
        operation: { ...sending.operation, phase: 'accepted', importId, resultUrl: resultUrl.href },
      }
      // A failed tab open must leave the accepted import available to the popup.
      await save(accepted)
      return await openResult(accepted)
    } finally {
      applyingImport = false
    }
  }

  async function start(state, selection) {
    if (!selection) return response(state, problem('INVALID_SELECTION'))
    const session = currentSession(state.session)
    if (!session) return response(state, problem('AUTH_REQUIRED'))
    const operation = state.operation?.userId === session.user.id ? state.operation : null
    if (isPending(operation)) return response(state, problem('PRIOR_IMPORT_PENDING'))
    if (operation?.phase === 'accepted' && operation.body === selection.body) return response(state)

    return submit({ ...selection, userId: session.user.id, key: newKey() }, session)
  }

  async function retry(state) {
    const session = currentSession(state.session)
    if (!session) return response(state, problem('AUTH_REQUIRED'))
    const operation = state.operation
    if (operation?.userId !== session.user.id || !isPending(operation)) {
      return response(state, problem('NOTHING_TO_RETRY'))
    }
    return submit(operation, session)
  }

  async function run(message, selection) {
    const state = await load()
    switch (message?.type) {
      case 'GET_STATE': return response(state)
      case 'LOGIN': return login(state, message)
      case 'LOGOUT': return logout(state)
      case 'START_IMPORT': return start(state, selection)
      case 'RETRY_IMPORT': return retry(state)
      case 'OPEN_RESULT': return openResult(state)
      default: return response(state, problem('UNKNOWN_MESSAGE'))
    }
  }

  function handle(message) {
    const selection = message?.type === 'START_IMPORT' ? serializeCandidates(message.candidates) : null
    const commandKey = selection ? `START_IMPORT:${selection.body}` :
      ['RETRY_IMPORT', 'OPEN_RESULT', 'LOGOUT'].includes(message?.type) ? message.type : null
    if (pendingCommands.has(commandKey)) return pendingCommands.get(commandKey)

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
