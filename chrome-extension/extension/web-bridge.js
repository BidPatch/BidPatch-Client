(() => {
  const base = new URL('__BIDPATCH_BRIDGE_BASE__')
  const origin = window.location.origin
  if (origin !== base.origin || !window.location.pathname.startsWith(base.pathname)) return
  const mode = '__BIDPATCH_BRIDGE_MODE__'
  const statuses = new Set(['opened', 'delayed', 'failed'])
  const validId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value)

  function post(type, data) {
    window.postMessage({ source: 'bidpatch-extension', type, ...data }, origin)
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.origin !== origin) return

    const message = event.data
    if (message?.source !== 'bidpatch-web' || message.type !== 'OPEN_NOTICE_IMPORT') return
    const { requestId, importId, statusOnly } = message
    if (!validId(requestId) || message.mode !== mode || (importId !== undefined && !validId(importId))) return
    post('OPEN_NOTICE_IMPORT_ACK', { requestId, mode })

    let reply
    try {
      reply = await chrome.runtime.sendMessage({ type: 'OPEN_NOTICE_IMPORT', requestId, mode, importId, statusOnly })
    } catch {
      // A lost first response can mean the tab already opened. A failed
      // follow-up must not keep the page in status-only mode forever.
    }
    const status = statuses.has(reply?.status) ? reply.status : (statusOnly ? 'failed' : 'delayed')
    post('OPEN_NOTICE_IMPORT_RESULT', { requestId, mode, status })
  })

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'BIDPATCH_IMPORT_RESULT' ||
        !validId(message.importId) || typeof message.userId !== 'string') return undefined
    const requestId = window.crypto.randomUUID()
    const initialRoute = window.location.hash
    const resultRoute = '#/notices?importId=' + message.importId

    const finish = (opened) => {
      window.clearTimeout(timeout)
      window.removeEventListener('message', receive)
      sendResponse({ opened })
    }
    const receive = (event) => {
      if (event.origin === origin && event.source === window && event.data?.source === 'bidpatch-web' &&
          event.data.type === 'BIDPATCH_IMPORT_RESULT_ACK' && event.data.requestId === requestId) {
        finish(event.data.opened === true)
      }
    }
    // The app changes the hash before sending its ACK. A new matching route
    // can therefore confirm delivery even when the ACK is delayed or lost.
    const timeout = window.setTimeout(() => {
      finish(initialRoute !== resultRoute && window.location.hash === resultRoute)
    }, 1800)
    window.addEventListener('message', receive)
    post('BIDPATCH_IMPORT_RESULT', { requestId, importId: message.importId, userId: message.userId })
    return true
  })
})()
