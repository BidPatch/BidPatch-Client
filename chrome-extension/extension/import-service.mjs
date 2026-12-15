import { MAX_CANDIDATES, requestCandidates, serializeCandidates } from './candidate-utils.mjs'
import { createImportApi, isSuccess } from './import-api.mjs'
import { problem } from './import-errors.mjs'
import { findRetryAttempt, isPending, originalSelection, overlappingPending, retrySelection } from './import-retry.mjs'
import { createImportSession } from './import-session.mjs'
import { createImportStorage } from './import-storage.mjs'

const EMPTY_STATE = { session: null, operations: [] }
const IMPORT_STATUSES = new Set(['QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED'])
const SESSION_ACTIONS = new Set(['START_IMPORT', 'PREPARE_RETRY_IMPORT', 'RETRY_IMPORT', 'OPEN_RESULT'])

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
  const api = createImportApi({ apiBaseUrl: settings.apiBaseUrl, fetch: fetchImpl, timeoutMs })
  const { currentSession, signIn, withAccess } = createImportSession(api, now)
  const { load, loadOperations, saveSession, saveOperations, updateOperation, stillSignedIn } =
    createImportStorage({ storage, operationStorage, apiBaseUrl: api.baseUrl, demo: settings.demo, currentSession })
  const webBase = new URL(settings.webBaseUrl)
  let applyingOperationId = null
  let accountGeneration = 0
  let queue = Promise.resolve()
  const pendingCommands = new Map()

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

  async function login(state, message) {
    const { session, error } = await signIn(message)
    if (error) return response(state, error)
    const { user } = session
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

  async function logout(state) {
    const { session, legacy } = state
    if (session) {
      const result = await withAccess(session, api.logout)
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
        return api.submit(accessToken, operation)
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
    const { reply, session } = await withAccess(state.session, accessToken => api.result(accessToken, importId))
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

    const approved = prepare ? null : serializeCandidates(message.candidates)
    const child = target && findRetryAttempt(state.operations, target, prepare, approved)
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
