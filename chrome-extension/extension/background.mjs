import { createImportService } from './import-service.mjs'
import { SETTINGS } from './settings.mjs'

const popupUrl = new URL(chrome.runtime.getURL('popup.html'))
const webBase = new URL(SETTINGS.webBaseUrl)
const mode = SETTINGS.demo ? 'demo' : 'live'
const launchesKey = 'bidpatch.launches'
const launchLifetimeMs = 30 * 60 * 1000
const launchPendingMs = 5000
const rapidRelaunchMs = 1800
const launchLimit = 64
const validId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value)

let launchQueue = Promise.resolve()
let localAccess
function persistentAccess() {
  localAccess ??= chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch((error) => {
    localAccess = undefined
    throw error
  })
  return localAccess
}
const operationStorage = {
  async get(key) {
    await persistentAccess()
    return chrome.storage.local.get(key)
  },
  async set(values) {
    await persistentAccess()
    await chrome.storage.local.set(values)
  },
}

async function openResult(url, { source, importId, userId } = {}) {
  if (Number.isInteger(source?.tabId) && validId(source.documentId) && validId(importId)) {
    let reply
    try {
      reply = await chrome.tabs.sendMessage(source.tabId, {
        type: 'BIDPATCH_IMPORT_RESULT', importId, userId,
      }, { documentId: source.documentId })
    } catch {
      // The original BidPatch document closed or navigated.
    }
    if (reply?.opened === true) {
      try {
        await chrome.tabs.update(source.tabId, { active: true })
        return
      } catch {
        // The originating tab closed between its acknowledgement and activation.
      }
    }
  }
  await chrome.tabs.create({ url })
}

const service = createImportService({
  storage: chrome.storage.session,
  operationStorage,
  openTab: openResult,
  settings: SETTINGS,
})

function isBidPatchTab(sender) {
  if (sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || !Number.isInteger(sender.tab.windowId)) return false
  try {
    const url = new URL(sender.url)
    return url.origin === webBase.origin && url.pathname.startsWith(webBase.pathname)
  } catch {
    return false
  }
}

function getPopup(sender) {
  try {
    const url = new URL(sender.url)
    if (url.protocol !== popupUrl.protocol || url.host !== popupUrl.host ||
        url.pathname !== popupUrl.pathname || url.hash) return null
    if (!url.search) return {}
    const importId = url.searchParams.get('retryImportId')
    return url.searchParams.size === 1 && validId(importId) ? { importId } : null
  } catch {
    return null
  }
}

async function readLaunches() {
  const { [launchesKey]: launches } = await chrome.storage.session.get(launchesKey)
  const now = Date.now()
  return (launches ?? []).filter((entry) => entry.createdAt > now - launchLifetimeMs)
    .map((entry) => entry.status === 'opening' && entry.createdAt <= now - launchPendingMs
      ? { ...entry, status: 'failed' }
      : entry)
}

async function openNoticeImport(windowId, importId) {
  if (importId) {
    const retryUrl = new URL(popupUrl)
    retryUrl.searchParams.set('retryImportId', importId)
    return (await chrome.tabs.create({ windowId, url: retryUrl.href }))?.id
  }
  if (SETTINGS.demo) {
    try {
      await chrome.action.openPopup({ windowId })
      return undefined
    } catch {
      // Chrome can refuse to show the popup when the window lost focus.
    }
  }
  return (await chrome.tabs.create({
    windowId, url: SETTINGS.demo ? popupUrl.href : SETTINGS.g2bHomeUrl,
  }))?.id
}

async function launchImport(message, sender) {
  const launches = await readLaunches()
  const { requestId, importId } = message
  const source = { tabId: sender.tab.id, documentId: sender.documentId }
  const sameSource = (launch) => launch.source.tabId === source.tabId && launch.source.documentId === source.documentId
  const existing = launches.find((launch) => launch.requestId === requestId && sameSource(launch))
  if (existing) {
    if (existing.importId !== importId) return { status: 'failed' }
    return { status: existing.status === 'opening' ? 'delayed' : existing.status }
  }
  if (message.statusOnly) return { status: 'failed' }
  const recent = launches.findLast((entry) => sameSource(entry) && entry.importId === importId)
  if (launches.length >= launchLimit) {
    const completed = launches.findIndex((launch) => launch.status !== 'opening')
    if (completed === -1) return { status: 'failed' }
    launches.splice(completed, 1)
  }

  // A second click can have its own request ID while targeting the same tab.
  // Keep both IDs queryable, without extending the original debounce window.
  if (recent?.status === 'opening' ||
      (recent?.status === 'opened' && Number.isInteger(recent.openedTabId) && Date.now() - recent.createdAt < rapidRelaunchMs)) {
    let reuse = true
    if (recent.status === 'opened') {
      try {
        await chrome.tabs.update(recent.openedTabId, { active: true })
      } catch {
        reuse = false
      }
    }
    if (reuse) {
      launches.push({ ...recent, requestId })
      await chrome.storage.session.set({ [launchesKey]: launches })
      return { status: recent.status === 'opening' ? 'delayed' : 'opened' }
    }
  }

  const launch = { requestId, importId, source, createdAt: Date.now(), status: 'opening' }
  launches.push(launch)
  await chrome.storage.session.set({ [launchesKey]: launches })
  try {
    launch.openedTabId = await openNoticeImport(sender.tab.windowId, importId)
    launch.status = 'opened'
  } catch {
    launch.status = 'failed'
  }
  // If Chrome opened the tab but recording that fact fails, the old 'opening'
  // record remains and a status check cannot open a duplicate tab.
  await chrome.storage.session.set({ [launchesKey]: launches })
  return { status: launch.status }
}

async function handlePopup(message, sender, popup) {
  if (popup.importId && ['PREPARE_RETRY_IMPORT', 'RETRY_IMPORT'].includes(message?.type) &&
      message.importId !== popup.importId) return { ok: false }
  const { sourceTabId, source: _ignoredSource, ...request } = message ?? {}
  if (message?.type === 'START_IMPORT' || message?.type === 'RETRY_IMPORT') {
    const targetTabId = popup.importId || SETTINGS.demo ? (sender.tab?.id ?? sourceTabId) : sourceTabId
    if (Number.isInteger(targetTabId)) {
      const launches = await readLaunches().catch(() => [])
      const launch = launches.findLast((entry) => entry.status === 'opened' && entry.importId === popup.importId &&
        (entry.openedTabId === targetTabId ||
          (SETTINGS.demo && !popup.importId && entry.openedTabId === undefined && entry.source.tabId === targetTabId)))
      if (validId(launch?.source.documentId)) request.source = launch.source
    }
  }
  return service.handle(request)
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return undefined
  const popup = getPopup(sender)
  if (popup) {
    handlePopup(message, sender, popup).then(sendResponse, () => sendResponse({ ok: false }))
    return true
  }
  if (message?.type !== 'OPEN_NOTICE_IMPORT' || !isBidPatchTab(sender) ||
      message.mode !== mode || !validId(message.requestId) ||
      (message.importId !== undefined && !validId(message.importId))) return undefined

  const pending = launchQueue.then(() => launchImport(message, sender))
  launchQueue = pending.catch(() => {})
  pending.then(sendResponse, () => sendResponse({ status: message.statusOnly ? 'failed' : 'delayed' }))
  return true
})
