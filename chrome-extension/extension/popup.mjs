import { SETTINGS } from './settings.mjs'

const elements = Object.fromEntries([
  'demo-banner', 'demo-login', 'account-status', 'login-form', 'email', 'password', 'account', 'account-email', 'logout',
  'connection-error', 'read-again', 'notice-panel', 'notice-heading', 'notice-status', 'skipped', 'selection-limit',
  'open-g2b', 'notice-fieldset', 'notice-list', 'start-import', 'result', 'operation-status', 'operation-error',
  'retry-items', 'retry', 'open-result',
].map((id) => [id, document.getElementById(id)]))
const demo = SETTINGS.demo === true
const maxCandidates = 100
const requestedRetryId = new URLSearchParams(globalThis.location?.search).get('retryImportId')

const noticeMessages = {
  WRONG_PAGE: '나라장터에 로그인한 뒤 입찰 → 입찰진행 → 나의투찰내역에서 확장을 다시 열어 주세요.',
  LOADING: '투찰 내역이 표시되면 다시 읽어 주세요.',
  EMPTY: '현재 조회 결과에 공고가 없습니다.',
  UNSUPPORTED: '현재 화면에서 공고번호를 읽지 못했습니다. 투찰 내역 화면에 공고번호가 표시되는지 확인해 주세요.',
  READY: 'BidPatch에 등록할 공고를 선택하세요. 같은 공고의 차수는 하나만 선택할 수 있습니다.',
}

const importResultMessages = {
  QUEUED: '서버에서 공고 가져오기를 기다리고 있습니다.',
  RUNNING: '서버에서 공고 정보를 확인하고 있습니다.',
  COMPLETED: '공고 가져오기 처리가 완료되었습니다.',
  PARTIAL_FAILED: '일부 공고를 가져오지 못했습니다. BidPatch에서 결과를 확인하세요.',
  FAILED: '공고를 가져오지 못했습니다. BidPatch에서 결과를 확인하세요.',
}

const selected = new Map()
let selectionOwner = null
let workerState = null
let readTab = null
let candidates = []
let reading = false
let busy = false
let refreshPending = false
let refreshRequested = false
let responseVersion = 0
let pollTimer
let retryPlan = null
let retryPreparedFor = null
let retryAttempt = null
let unavailableResult = null
let pinnedResultId = null

function sessionBinding(session) {
  return { expectedUserId: session?.user.id, expectedSessionId: session?.sessionId }
}

function connectionError(message = '') {
  elements['connection-error'].textContent = message
  elements['connection-error'].hidden = !message
}

function renderControls() {
  const phase = workerState?.operation?.phase
  const hasSession = Boolean(workerState?.session)
  const sending = phase === 'sending'
  elements['notice-fieldset'].disabled = !hasSession || reading || busy
  elements['read-again'].disabled = reading || busy
  elements['start-import'].disabled = !hasSession || !candidates.length || !selected.size ||
    selected.size > maxCandidates || reading || busy || sending
  elements['start-import'].textContent = selected.size ? `공고 ${selected.size}건 가져오기` : '선택한 공고 가져오기'
  elements['selection-limit'].hidden = !candidates.length
  elements['selection-limit'].textContent = selected.size === maxCandidates
    ? `최대 ${maxCandidates}건을 선택했습니다. 다른 공고를 추가하려면 기존 선택을 해제해 주세요.`
    : `한 번에 최대 ${maxCandidates}건을 선택할 수 있습니다.`
  elements['login-form'].querySelector('button').disabled = busy
  elements['demo-login'].disabled = busy
  elements.logout.disabled = busy || sending
  elements.retry.disabled = busy || !hasSession
  elements['open-result'].disabled = busy || !hasSession
}

function renderState() {
  const { session } = workerState ?? {}
  const operation = visibleOperation()
  elements['account-status'].hidden = Boolean(session)
  elements['account-status'].textContent = workerState
    ? (demo ? '시연 계정으로 로그인해 예제 공고를 가져올 수 있습니다.' : '공고를 등록하려면 BidPatch 계정으로 로그인하세요.')
    : '로그인 상태를 확인하고 있습니다.'
  elements['login-form'].hidden = demo || !workerState || Boolean(session)
  elements['demo-login'].hidden = !demo || !workerState || Boolean(session)
  elements.account.hidden = !session
  elements['account-email'].textContent = session ? session.user.email : ''

  const messages = {
    sending: '선택한 공고를 서버에 보내고 있습니다.',
    retryable: '접수 여부를 확인하지 못했습니다. 같은 요청을 다시 보낼 수 있습니다.',
    accepted: `공고 ${operation?.candidateCount ?? 0}건의 가져오기 요청이 접수되었습니다.`,
    stale: '서버에서 이전 가져오기 결과를 확인할 수 없습니다.',
    failed: '가져오기 요청에 실패했습니다.',
  }
  const action = retryAction(operation)
  const plan = action === 'confirm' ? retryPlan : null
  const retryCandidates = plan?.candidates ?? (action === 'recover' ? operation.candidates : undefined) ?? []
  const error = operation?.error?.message || ''
  elements.result.hidden = !operation && !requestedRetryId && !plan
  let status = importResultMessages[operation?.resultStatus] ?? messages[operation?.phase]
  if (operation?.hasUnverified) status = '상태 미확인 공고가 있습니다.'
  if (operation?.phase === 'accepted' && operation.retryExhausted) status = '현재 다시 가져올 공고가 없습니다. 결과를 확인해 주세요.'
  if (operation?.importId) status = `가져오기 ${operation.importId} · ${status}`
  if (plan) {
    status = `가져오기 ${plan.importId}에서 아래 ${plan.candidates.length}건을 다시 가져옵니다.`
    if (plan.hasUnverified) status += ' 상태 미확인 공고를 포함합니다.'
  }
  elements['operation-status'].textContent = status ??
    (requestedRetryId ? (unavailableResult ? messages.stale : `가져오기 ${requestedRetryId}의 재시도 대상을 확인해 주세요.`) : '')
  elements['operation-error'].textContent = error
  elements['operation-error'].hidden = !error
  elements['retry-items'].replaceChildren(...retryCandidates.map((candidate) => {
    const item = document.createElement('li')
    item.textContent = candidateLabel(candidate)
    return item
  }))
  elements['retry-items'].hidden = retryCandidates.length === 0
  elements.retry.hidden = !action
  elements.retry.textContent = plan ? '표시된 공고 다시 가져오기'
    : action === 'recover' ? '같은 요청 다시 보내기' : '재시도 대상 확인'
  elements['open-result'].hidden = operation?.phase !== 'accepted' || !operation.importId || unavailableResult === operation.importId
  renderControls()
}

function visibleOperation() {
  const operation = workerState?.operation
  if (requestedRetryId && retryAttempt) {
    return operation?.importId === retryAttempt.importId ? operation : retryAttempt
  }
  if (requestedRetryId && operation?.importId !== requestedRetryId) return null
  return operation
}

// A dedicated page can retry only its original ID. A newly accepted child
// belongs on its own results page, even when the child also partially failed.
function retryAction(operation) {
  if (!workerState?.session || retryAttempt || operation?.retryExhausted || operation?.phase === 'stale') return null
  const target = requestedRetryId ?? operation?.importId
  if (target && unavailableResult === target) return null
  if (retryPlan && target === retryPlan.importId) return 'confirm'
  if (!requestedRetryId && operation?.phase === 'retryable' && operation.operationId) return 'recover'
  if (requestedRetryId && !operation) return 'prepare'
  if (operation?.phase === 'accepted' && (operation.resultStatus !== 'COMPLETED' || operation.hasUnverified)) return 'prepare'
  return null
}

function updateWorkerState(state) {
  const old = workerState?.session
  if (old?.user.id !== state.session?.user.id || old?.sessionId !== state.session?.sessionId) {
    if (old && state.session && (selected.size || retryPlan)) {
      connectionError('로그인 정보가 바뀌었습니다. 가져올 공고를 다시 확인해 주세요.')
    }
    selected.clear()
    selectionOwner = null
    for (const checkbox of elements['notice-list'].querySelectorAll('input[type="checkbox"]')) checkbox.checked = false
    retryPlan = null
    retryPreparedFor = null
    retryAttempt = null
    unavailableResult = null
    pinnedResultId = null
  }
  if (pinnedResultId !== state.operation?.importId) pinnedResultId = null
  if (!requestedRetryId && retryPlan?.importId !== state.operation?.importId) retryPlan = null
  if (state.operation?.phase === 'stale' || state.operation?.retryExhausted) {
    if (state.operation.importId === retryPlan?.importId) retryPlan = null
  }
  workerState = state
  renderState()
}

function schedulePoll() {
  clearTimeout(pollTimer)
  if (workerState?.operation?.phase === 'sending') pollTimer = setTimeout(refreshState, 1200)
}

async function refreshState() {
  if (busy || refreshPending) {
    refreshRequested = true
    return
  }
  const version = responseVersion
  refreshPending = true
  refreshRequested = false
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GET_STATE',
      ...(pinnedResultId ? { importId: pinnedResultId, ...sessionBinding(workerState.session) } : {}),
    })
    if (version !== responseVersion) return
    if (response?.ok && response.state) {
      updateWorkerState(response.state)
    } else {
      connectionError(response?.error?.message || 'BidPatch 계정 상태를 확인하지 못했습니다. 확장을 다시 열어 주세요.')
    }
  } catch {
    if (version === responseVersion) connectionError('확장 연결 오류가 발생했습니다. 확장을 다시 열어 주세요.')
  } finally {
    refreshPending = false
    schedulePoll()
    if (refreshRequested && !busy) refreshState()
    if (requestedRetryId && workerState?.session && retryPreparedFor !== workerState.session.user.id && !busy) {
      withCommand(prepareRequestedRetry)
    }
  }
}

async function runCommand(message) {
  try {
    const bound = !['LOGIN', 'LOGOUT'].includes(message.type)
    const response = await chrome.runtime.sendMessage({
      ...(bound ? sessionBinding(workerState?.session) : {}), ...message,
    })
    if (response?.state) updateWorkerState(response.state)
    if (bound && response?.state?.session) {
      const operation = response.state.operation
      if (['RESULT_NOT_FOUND', 'RESULT_UNAVAILABLE'].includes(response.error?.code)) {
        unavailableResult = message.importId ?? operation?.importId
        pinnedResultId = null
        retryPlan = null
      } else if (operation?.phase === 'accepted' && (response.ok || response.retryPlan || response.error?.code === 'RESULT_OPEN_FAILED')) {
        unavailableResult = null
        pinnedResultId = operation.importId
      }
      renderState()
    }
    if (!response?.ok && (!response?.error || response.error.code !== visibleOperation()?.error?.code)) {
      connectionError(response?.error?.message || '요청을 처리하지 못했습니다.')
    }
    return response
  } catch {
    connectionError('확장 연결 오류가 발생했습니다. 확장을 다시 열어 요청 상태를 확인해 주세요.')
  }
}

async function withCommand(action) {
  if (busy) return
  busy = true
  responseVersion += 1
  connectionError()
  renderControls()
  try {
    await action()
  } finally {
    busy = false
    renderControls()
    schedulePoll()
    if (refreshRequested) refreshState()
  }
}

async function prepareRetry(importId) {
  retryPlan = null
  const response = await runCommand({ type: 'PREPARE_RETRY_IMPORT', importId })
  if (response?.retryPlan?.importId === importId && response.retryPlan.candidates?.length) {
    retryPlan = response.retryPlan
  } else if (requestedRetryId && response?.ok) {
    const operation = response.state?.operation
    if (operation?.phase === 'accepted' && operation.importId && operation.importId !== importId) retryAttempt = operation
  }
  renderState()
}

async function prepareRequestedRetry() {
  const userId = workerState?.session?.user.id
  if (!requestedRetryId || !userId || retryPreparedFor === userId) return
  retryPreparedFor = userId
  await prepareRetry(requestedRetryId)
}

async function signIn(email, password) {
  const response = await runCommand({ type: 'LOGIN', email, password })
  if (response?.ok) await prepareRequestedRetry()
}

async function retryImport() {
  const operation = visibleOperation()
  const action = retryAction(operation)
  if (!action) return
  if (action === 'prepare') return prepareRetry(requestedRetryId ?? operation.importId)
  const plan = action === 'confirm' ? retryPlan : null
  const target = plan ? { importId: plan.importId, candidates: plan.candidates } : { operationId: operation.operationId }
  const response = await runCommand({ type: 'RETRY_IMPORT', ...target })
  if (response?.retryPlan && response.retryPlan.importId === plan?.importId && response.retryPlan.candidates?.length) {
    retryPlan = response.retryPlan
  } else if (response?.state?.session && (response.ok || response.error?.code === 'RESULT_OPEN_FAILED')) {
    retryPlan = null
    const next = response.state.operation
    if (requestedRetryId && next?.phase === 'accepted' && next.importId !== requestedRetryId) retryAttempt = next
  }
  renderState()
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab
}

function matchesReadTab(tab, previous) {
  return previous && tab?.id === previous.id && tab?.windowId === previous.windowId && tab?.url === previous.url &&
    !tab.pendingUrl && tab.status !== 'loading'
}

function isG2bTab(tab) {
  if (typeof tab?.id !== 'number' || typeof tab.url !== 'string') return false
  return SETTINGS.allowedG2bOrigins.includes(new URL(tab.url).origin)
}

function candidateKey(candidate) {
  return JSON.stringify([candidate.noticeNumber, candidate.officialRevision ?? null])
}

function candidateLabel(candidate) {
  return candidate.officialRevision ? `${candidate.noticeNumber} · 차수 ${candidate.officialRevision}` : candidate.noticeNumber
}

async function readTabNotices(tab, documentId) {
  if (!isG2bTab(tab)) return { status: 'WRONG_PAGE', candidates: [], skipped: 0 }
  const target = { tabId: tab.id, ...(documentId ? { documentIds: [documentId] } : {}) }
  const frames = await chrome.scripting.executeScript({ target, files: ['read-bids.js'] })
  const frame = frames.find((entry) => entry.frameId === 0)
  const result = frame?.result
  if (!result || !Object.hasOwn(noticeMessages, result.status)) throw new Error('Invalid reader response')
  if (result.status === 'READY' && (!frame.documentId || !result.viewContext)) throw new Error('Missing document identity')
  const unique = new Map()
  for (const entry of result.candidates ?? []) {
    if (typeof entry?.noticeNumber !== 'string' || !entry.noticeNumber) continue
    const candidate = { noticeNumber: entry.noticeNumber.toUpperCase() }
    if (typeof entry.officialRevision === 'string' && entry.officialRevision) candidate.officialRevision = entry.officialRevision
    if (typeof entry.title === 'string' && entry.title) candidate.title = entry.title
    unique.set(candidateKey(candidate), candidate)
  }
  return {
    status: result.status,
    candidates: [...unique.values()],
    skipped: result.skipped,
    documentId: frame.documentId,
    viewContext: result.viewContext,
  }
}

function noticeOption(candidate) {
  const item = document.createElement('li')
  const label = document.createElement('label')
  label.className = 'notice-option'
  const checkbox = document.createElement('input')
  checkbox.type = 'checkbox'
  const key = candidateKey(candidate)
  checkbox.dataset.key = key
  checkbox.dataset.number = candidate.noticeNumber
  checkbox.checked = selected.get(candidate.noticeNumber) === key
  const details = document.createElement('span')
  if (candidate.title) {
    const title = document.createElement('span')
    title.className = 'notice-title'
    title.textContent = candidate.title
    details.append(title)
  }
  const identifier = document.createElement('span')
  identifier.className = 'notice-id'
  identifier.textContent = candidateLabel(candidate)
  details.append(identifier)
  label.append(checkbox, details)
  item.append(label)
  return item
}

function showNotices(result, message = noticeMessages[result.status]) {
  candidates = result.status === 'READY' ? result.candidates : []
  elements['notice-status'].textContent = message || '현재 페이지를 읽지 못했습니다. 다시 읽어 주세요.'
  elements['open-g2b'].hidden = result.status !== 'WRONG_PAGE'
  const skipped = Number.isSafeInteger(result.skipped) && result.skipped > 0 ? result.skipped : 0
  elements.skipped.textContent = skipped ? `공고번호나 차수를 확인할 수 없는 행 ${skipped}개는 제외했습니다.` : ''
  elements.skipped.hidden = !skipped
  elements['notice-list'].replaceChildren(...candidates.map(noticeOption))
  elements['notice-fieldset'].hidden = !candidates.length
  elements['start-import'].hidden = !candidates.length
  renderControls()
}

function sameResultView(tab, result, previous) {
  return result?.status === 'READY' && matchesReadTab(tab, previous) &&
    result.documentId === previous.documentId && result.viewContext === previous.viewContext
}

async function isCurrentDocument(previous) {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: previous.id, documentIds: [previous.documentId] },
    func: () => document.visibilityState === 'visible',
  })
  return frame?.frameId === 0 && frame.documentId === previous.documentId && frame.result === true
}

async function scan() {
  if (reading || busy) return
  reading = true
  const previous = readTab
  readTab = null
  showNotices({}, demo ? '예제 공고를 불러오고 있습니다.' : '현재 탭을 읽고 있습니다.')
  try {
    if (demo) {
      const { DEMO_CANDIDATES } = await import('./demo-data.mjs')
      showNotices({ status: 'READY', candidates: DEMO_CANDIDATES }, '가져오기를 시연할 예제 공고를 선택하세요.')
      return
    }
    const tab = await activeTab()
    const result = await readTabNotices(tab)
    const before = selected.size
    if (sameResultView(tab, result, previous)) {
      const keys = new Set(result.candidates.map(candidateKey))
      for (const [number, key] of selected) {
        if (!keys.has(key)) selected.delete(number)
      }
    } else {
      selected.clear()
    }
    if (result.status === 'READY') {
      readTab = { id: tab.id, url: tab.url, windowId: tab.windowId, documentId: result.documentId, viewContext: result.viewContext }
    }
    const removed = before - selected.size
    showNotices(result, removed ? `${noticeMessages[result.status]} 다시 확인이 필요한 선택 ${removed}건을 해제했습니다.` : undefined)
  } catch {
    selected.clear()
    showNotices({}, demo ? '예제 공고를 불러오지 못했습니다.' : undefined)
  } finally {
    reading = false
    renderControls()
  }
}

async function confirmCurrentSelection(accepted) {
  const previous = readTab
  try {
    if (matchesReadTab(await activeTab(), previous) && await isCurrentDocument(previous)) {
      const tab = await activeTab()
      if (matchesReadTab(tab, previous)) {
        // Do not await more browser lookups after reading the actual rows.
        const current = await readTabNotices(tab, previous.documentId)
        const keys = new Set(current.candidates.map(candidateKey))
        if (sameResultView(tab, current, previous) && accepted.every(candidate => keys.has(candidateKey(candidate)))) return true
      }
    }
  } catch {
    // A failed browser query cannot confirm the selection.
  }
  readTab = null
  selected.clear()
  showNotices({}, '현재 페이지가 바뀌었거나 다시 읽을 수 없습니다. 다시 읽기 후 공고를 선택해 주세요.')
  return false
}

async function startImport() {
  const binding = selectionOwner
  if (!binding || !workerState?.session || binding.expectedUserId !== workerState.session.user.id ||
      binding.expectedSessionId !== workerState.session.sessionId) return
  const accepted = candidates.filter((candidate) => selected.get(candidate.noticeNumber) === candidateKey(candidate))
  if (!accepted.length || accepted.length > maxCandidates || (!demo && !(await confirmCurrentSelection(accepted)))) return

  const sourceTabId = demo ? (await activeTab().catch(() => null))?.id : readTab.id
  retryPlan = null
  pinnedResultId = null
  renderState()
  await runCommand({
    type: 'START_IMPORT',
    ...binding,
    ...(Number.isInteger(sourceTabId) ? { sourceTabId } : {}),
    candidates: accepted.map(({ noticeNumber, officialRevision }) => (
      officialRevision ? { noticeNumber, officialRevision } : { noticeNumber }
    )),
  })
}

elements['notice-list'].addEventListener('change', (event) => {
  const checkbox = event.target
  if (checkbox.type !== 'checkbox') return
  const { key, number } = checkbox.dataset
  if (!workerState?.session || busy || reading) {
    checkbox.checked = selected.get(number) === key
    return
  }
  if (checkbox.checked) {
    if (!selected.size) selectionOwner = sessionBinding(workerState.session)
    if (!selected.has(number) && selected.size === maxCandidates) {
      checkbox.checked = false
      return
    }
    selected.set(number, key)
    for (const row of elements['notice-list'].querySelectorAll('input[type="checkbox"]')) {
      if (row !== checkbox && row.dataset.number === number) row.checked = false
    }
  } else if (selected.get(number) === key) {
    selected.delete(number)
  }
  renderControls()
})

elements['read-again'].addEventListener('click', scan)
elements['open-g2b'].addEventListener('click', async () => {
  try {
    await chrome.tabs.create({ url: SETTINGS.g2bHomeUrl })
  } catch {
    elements['notice-status'].textContent = '나라장터 탭을 열지 못했습니다.'
  }
})
elements['start-import'].addEventListener('click', () => withCommand(startImport))
elements['login-form'].addEventListener('submit', (event) => {
  event.preventDefault()
  if (demo) return
  const email = elements.email.value.trim()
  const password = elements.password.value
  elements.password.value = ''
  withCommand(() => signIn(email, password))
})
if (demo) {
  elements['demo-banner'].hidden = false
  elements['notice-heading'].textContent = '예제 공고'
  elements['read-again'].hidden = true
  elements['demo-login'].addEventListener('click', () => withCommand(async () => {
    const { DEMO_ACCOUNT: { email, password } } = await import('./demo-data.mjs')
    await signIn(email, password)
  }))
}
elements.logout.addEventListener('click', () => withCommand(() => runCommand({ type: 'LOGOUT' })))
elements.retry.addEventListener('click', () => withCommand(retryImport))
elements['open-result'].addEventListener('click', () => {
  const importId = visibleOperation()?.importId
  if (importId && !elements['open-result'].hidden) withCommand(() => runCommand({ type: 'OPEN_RESULT', importId }))
})

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'session' || area === 'local') refreshState()
})

elements['notice-panel'].hidden = Boolean(requestedRetryId)
refreshState()
if (!requestedRetryId) scan()
