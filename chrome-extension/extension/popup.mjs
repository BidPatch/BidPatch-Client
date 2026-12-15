import { SETTINGS } from './settings.mjs'

const elements = Object.fromEntries([
  'demo-banner', 'demo-login', 'account-status', 'login-form', 'email', 'password', 'account', 'account-email', 'logout',
  'connection-error', 'read-again', 'notice-heading', 'notice-status', 'skipped', 'open-g2b', 'notice-fieldset',
  'notice-list', 'start-import', 'result', 'operation-status', 'operation-error', 'retry', 'open-result',
].map((id) => [id, document.getElementById(id)]))
const demo = SETTINGS.demo === true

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
let workerState = null
let readTab = null
let candidates = []
let reading = false
let busy = false
let refreshPending = false
let refreshRequested = false
let responseVersion = 0
let pollTimer

function connectionError(message = '') {
  elements['connection-error'].textContent = message
  elements['connection-error'].hidden = !message
}

function renderControls() {
  const phase = workerState?.operation?.phase
  const hasSession = Boolean(workerState?.session)
  const sending = phase === 'sending'
  elements['notice-fieldset'].disabled = reading || busy
  elements['read-again'].disabled = reading || busy
  elements['start-import'].disabled = !hasSession || !selected.size || reading || busy || sending || phase === 'retryable'
  elements['start-import'].textContent = selected.size ? `공고 ${selected.size}건 가져오기` : '선택한 공고 가져오기'
  elements['login-form'].querySelector('button').disabled = busy
  elements['demo-login'].disabled = busy
  elements.logout.disabled = busy || sending
  elements.retry.disabled = busy || !hasSession
  elements['open-result'].disabled = busy || !hasSession
}

function renderState() {
  const { session, operation } = workerState ?? {}
  elements['account-status'].hidden = Boolean(session)
  elements['account-status'].textContent = workerState
    ? (demo ? '시연 계정으로 로그인해 예제 공고를 가져올 수 있습니다.' : '공고를 등록하려면 BidPatch 계정으로 로그인하세요.')
    : '로그인 상태를 확인하고 있습니다.'
  elements['login-form'].hidden = demo || !workerState || Boolean(session)
  elements['demo-login'].hidden = !demo || !workerState || Boolean(session)
  elements.account.hidden = !session
  elements['account-email'].textContent = session ? session.user.email : ''

  if (!operation) {
    elements.result.hidden = true
  } else {
    const messages = {
      sending: `공고 ${operation.candidateCount}건을 전송하고 있습니다.`,
      retryable: '접수 여부를 확인하지 못했습니다. 같은 요청을 다시 보낼 수 있습니다.',
      accepted: `공고 ${operation.candidateCount}건의 가져오기 요청이 접수되었습니다.`,
      failed: '가져오기 요청에 실패했습니다.',
    }
    const error = operation.error?.message || ''
    elements.result.hidden = false
    elements['operation-status'].textContent = importResultMessages[operation.resultStatus] ?? messages[operation.phase] ?? ''
    elements['operation-error'].textContent = error
    elements['operation-error'].hidden = !error
    const awaitingResult = operation.phase === 'accepted' &&
      (!operation.resultStatus || operation.resultStatus === 'QUEUED' || operation.resultStatus === 'RUNNING')
    elements.retry.hidden = operation.phase !== 'retryable' && !awaitingResult
    elements.retry.textContent = awaitingResult ? '상태 확인 후 재시도' : '같은 요청 다시 보내기'
    elements['open-result'].hidden = operation.phase !== 'accepted' || !operation.importId
  }
  renderControls()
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
    const response = await chrome.runtime.sendMessage({ type: 'GET_STATE' })
    if (version !== responseVersion) return
    if (response?.ok && response.state) {
      workerState = response.state
      renderState()
    } else {
      connectionError(response?.error?.message || 'BidPatch 계정 상태를 확인하지 못했습니다. 확장을 다시 열어 주세요.')
    }
  } catch {
    if (version === responseVersion) connectionError('확장 연결 오류가 발생했습니다. 확장을 다시 열어 주세요.')
  } finally {
    refreshPending = false
    schedulePoll()
    if (refreshRequested && !busy) refreshState()
  }
}

async function runCommand(message) {
  try {
    const response = await chrome.runtime.sendMessage(message)
    if (response?.state) {
      workerState = response.state
      renderState()
    }
    if (!response?.ok && (!response?.error || response.error.code !== response.state?.operation?.error?.code)) {
      connectionError(response?.error?.message || '요청을 처리하지 못했습니다.')
    }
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

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab
}

function matchesReadTab(tab) {
  return tab?.id === readTab.id && tab?.url === readTab.url
}

function isG2bTab(tab) {
  if (typeof tab?.id !== 'number' || typeof tab.url !== 'string') return false
  return SETTINGS.allowedG2bOrigins.includes(new URL(tab.url).origin)
}

function candidateKey(candidate) {
  return JSON.stringify([candidate.noticeNumber, candidate.officialRevision ?? null])
}

async function readTabNotices(tab) {
  if (!isG2bTab(tab)) return { status: 'WRONG_PAGE', candidates: [], skipped: 0 }
  const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['read-bids.js'] })
  const result = frames.find((frame) => frame.frameId === 0)?.result
  if (!result || !Object.hasOwn(noticeMessages, result.status)) throw new Error('Invalid reader response')
  const unique = new Map()
  for (const entry of result.candidates ?? []) {
    if (typeof entry?.noticeNumber !== 'string' || !entry.noticeNumber) continue
    const candidate = { noticeNumber: entry.noticeNumber }
    if (typeof entry.officialRevision === 'string' && entry.officialRevision) candidate.officialRevision = entry.officialRevision
    if (typeof entry.title === 'string' && entry.title) candidate.title = entry.title
    unique.set(candidateKey(candidate), candidate)
  }
  return { status: result.status, candidates: [...unique.values()], skipped: result.skipped }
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
  identifier.textContent = candidate.officialRevision
    ? `${candidate.noticeNumber} · 차수 ${candidate.officialRevision}`
    : candidate.noticeNumber
  details.append(identifier)
  label.append(checkbox, details)
  item.append(label)
  return item
}

function showNotices(tab, result, message = noticeMessages[result.status]) {
  candidates = result.status === 'READY' ? result.candidates : []
  readTab = candidates.length && tab ? { id: tab.id, url: tab.url } : null
  elements['notice-status'].textContent = message || '현재 페이지를 읽지 못했습니다. 다시 읽어 주세요.'
  elements['open-g2b'].hidden = result.status !== 'WRONG_PAGE'
  const skipped = Number.isSafeInteger(result.skipped) && result.skipped > 0 ? result.skipped : 0
  elements.skipped.textContent = skipped ? `공고번호를 확인할 수 없는 행 ${skipped}개는 제외했습니다.` : ''
  elements.skipped.hidden = !skipped
  elements['notice-list'].replaceChildren(...candidates.map(noticeOption))
  elements['notice-fieldset'].hidden = !candidates.length
  elements['start-import'].hidden = !candidates.length
  renderControls()
}

async function scan() {
  if (reading || busy) return
  reading = true
  selected.clear()
  showNotices(null, {}, demo ? '예제 공고를 불러오고 있습니다.' : '현재 탭을 읽고 있습니다.')
  try {
    if (demo) {
      const { DEMO_CANDIDATES } = await import('./demo-data.mjs')
      showNotices(null, { status: 'READY', candidates: DEMO_CANDIDATES }, '가져오기를 시연할 예제 공고를 선택하세요.')
      return
    }
    const tab = await activeTab()
    showNotices(tab, await readTabNotices(tab))
  } catch {
    showNotices(null, {}, demo ? '예제 공고를 불러오지 못했습니다.' : undefined)
  } finally {
    reading = false
    renderControls()
  }
}

async function confirmCurrentSelection(accepted) {
  if (!readTab) return false
  let tab
  let current
  try {
    tab = await activeTab()
    if (matchesReadTab(tab)) {
      current = await readTabNotices(tab)
      if (!matchesReadTab(await activeTab())) current = null
    }
  } catch {
    // The tab may close or navigate during the second read.
  }
  const currentKeys = new Set(current?.candidates.map(candidateKey))
  if (current?.status !== 'READY' || accepted.some((candidate) => !currentKeys.has(candidateKey(candidate)))) {
    selected.clear()
    showNotices(tab, current ?? {}, '현재 페이지가 바뀌었거나 다시 읽을 수 없습니다. 공고를 다시 확인하고 선택해 주세요.')
    return false
  }
  return true
}

async function startImport() {
  const accepted = candidates.filter((candidate) => selected.get(candidate.noticeNumber) === candidateKey(candidate))
  if (!accepted.length || (!demo && !(await confirmCurrentSelection(accepted)))) return

  await runCommand({
    type: 'START_IMPORT',
    candidates: accepted.map(({ noticeNumber, officialRevision }) => (
      officialRevision ? { noticeNumber, officialRevision } : { noticeNumber }
    )),
  })
}

elements['notice-list'].addEventListener('change', (event) => {
  const checkbox = event.target
  if (checkbox.type !== 'checkbox') return
  const { key, number } = checkbox.dataset
  if (checkbox.checked) {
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
  withCommand(() => runCommand({ type: 'LOGIN', email, password }))
})
if (demo) {
  elements['demo-banner'].hidden = false
  elements['notice-heading'].textContent = '예제 공고'
  elements['read-again'].hidden = true
  elements['demo-login'].addEventListener('click', () => withCommand(async () => {
    const { DEMO_ACCOUNT: { email, password } } = await import('./demo-data.mjs')
    await runCommand({ type: 'LOGIN', email, password })
  }))
}
elements.logout.addEventListener('click', () => withCommand(() => runCommand({ type: 'LOGOUT' })))
elements.retry.addEventListener('click', () => withCommand(() => runCommand({ type: 'RETRY_IMPORT' })))
elements['open-result'].addEventListener('click', () => withCommand(() => runCommand({ type: 'OPEN_RESULT' })))

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'session') refreshState()
})

refreshState()
scan()
