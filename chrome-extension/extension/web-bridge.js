(() => {
  const origin = window.location.origin
  const statuses = new Set(['opened', 'unavailable', 'failed'])

  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.origin !== origin) return

    const message = event.data
    if (message?.source !== 'bidpatch-web' || message.type !== 'OPEN_NOTICE_IMPORT') return
    const { requestId, mode } = message
    if (typeof requestId !== 'string' || !requestId || requestId.length > 128) return
    if (mode !== undefined && mode !== 'demo' && mode !== 'live') return

    let reply
    try {
      reply = await chrome.runtime.sendMessage({ type: 'OPEN_NOTICE_IMPORT', mode })
    } catch {
      return
    }
    if (!statuses.has(reply?.status)) return

    window.postMessage({
      source: 'bidpatch-extension',
      type: 'OPEN_NOTICE_IMPORT_RESULT',
      requestId,
      status: reply.status,
    }, origin)
  })
})()
