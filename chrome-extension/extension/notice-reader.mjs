import { displayedCandidateKey } from './candidate-utils.mjs'
import { SETTINGS } from './settings.mjs'

const readerStatuses = new Set(['WRONG_PAGE', 'LOADING', 'EMPTY', 'UNSUPPORTED', 'READY'])

export async function activeTab() {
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

async function readTabNotices(tab, documentId) {
  if (!isG2bTab(tab)) return { status: 'WRONG_PAGE', candidates: [], skipped: 0 }
  const target = { tabId: tab.id, ...(documentId ? { documentIds: [documentId] } : {}) }
  const frames = await chrome.scripting.executeScript({ target, files: ['read-bids.js'] })
  const frame = frames.find((entry) => entry.frameId === 0)
  const result = frame?.result
  if (!result || !readerStatuses.has(result.status)) throw new Error('Invalid reader response')
  if (result.status === 'READY' && (!frame.documentId || !result.viewContext)) throw new Error('Missing document identity')
  const unique = new Map()
  for (const entry of result.candidates ?? []) {
    if (typeof entry?.noticeNumber !== 'string' || !entry.noticeNumber) continue
    const candidate = { noticeNumber: entry.noticeNumber.toUpperCase() }
    if (typeof entry.officialRevision === 'string' && entry.officialRevision) candidate.officialRevision = entry.officialRevision
    if (typeof entry.title === 'string' && entry.title) candidate.title = entry.title
    unique.set(displayedCandidateKey(candidate), candidate)
  }
  return {
    status: result.status,
    candidates: [...unique.values()],
    skipped: result.skipped,
    documentId: frame.documentId,
    viewContext: result.viewContext,
  }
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

export async function readNoticeView(previous) {
  const tab = await activeTab()
  const result = await readTabNotices(tab)
  const source = result.status === 'READY'
    ? { id: tab.id, url: tab.url, windowId: tab.windowId, documentId: result.documentId, viewContext: result.viewContext }
    : null
  return { result, source, sameView: sameResultView(tab, result, previous) }
}

export async function confirmCurrentSelection(previous, accepted) {
  try {
    if (!matchesReadTab(await activeTab(), previous) || !await isCurrentDocument(previous)) return false
    const tab = await activeTab()
    if (!matchesReadTab(tab, previous)) return false
    // Do not await more browser lookups after reading the actual rows.
    const current = await readTabNotices(tab, previous.documentId)
    if (!sameResultView(tab, current, previous)) return false
    const keys = new Set(current.candidates.map(displayedCandidateKey))
    return accepted.every(candidate => keys.has(displayedCandidateKey(candidate)))
  } catch {
    // A failed browser query cannot confirm the selection.
    return false
  }
}
