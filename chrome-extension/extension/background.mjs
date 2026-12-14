import { createImportService } from './import-service.mjs'
import { SETTINGS } from './settings.mjs'

const service = createImportService({
  storage: chrome.storage.session,
  openTab: (url) => chrome.tabs.create({ url }),
  settings: SETTINGS,
})
const popupUrl = chrome.runtime.getURL('popup.html')
const webBase = new URL(SETTINGS.webBaseUrl)
const mode = SETTINGS.demo ? 'demo' : 'live'

function isBidPatchTab(sender) {
  if (sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || !Number.isInteger(sender.tab.windowId)) return false
  let url
  try {
    url = new URL(sender.url)
  } catch {
    return false
  }
  return url.origin === webBase.origin && url.pathname.startsWith(webBase.pathname)
}

async function openNoticeImport(windowId) {
  if (SETTINGS.demo) {
    try {
      await chrome.action.openPopup({ windowId })
      return { status: 'opened' }
    } catch {
      // Chrome may refuse to show the toolbar popup when the window lost focus.
    }
  }
  try {
    await chrome.tabs.create({ windowId, url: SETTINGS.demo ? popupUrl : SETTINGS.g2bHomeUrl })
    return { status: 'opened' }
  } catch {
    return { status: 'failed' }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return undefined
  if (sender.url === popupUrl) {
    service.handle(message).then(sendResponse)
    return true
  }
  if (message?.type !== 'OPEN_NOTICE_IMPORT' || !isBidPatchTab(sender)) return undefined
  if (message.mode !== undefined && message.mode !== mode) return undefined
  openNoticeImport(sender.tab.windowId).then(sendResponse)
  return true
})
