type ImportMode = 'demo' | 'live'
export type ImportLaunchResult = 'opened' | 'unavailable' | 'failed'

export async function requestNoticeImport(mode: ImportMode, signal: AbortSignal): Promise<ImportLaunchResult> {
  if (signal.aborted) return 'unavailable'

  const origin = window.location.origin
  const requestId = window.crypto.randomUUID()

  return new Promise((resolve) => {
    const finish = (result: ImportLaunchResult) => {
      window.clearTimeout(timeout)
      window.removeEventListener('message', receive)
      signal.removeEventListener('abort', abort)
      resolve(result)
    }
    const abort = () => finish('unavailable')
    const receive = (event: MessageEvent) => {
      const response = event.data
      if (
        event.source === window && event.origin === origin &&
        response?.source === 'bidpatch-extension' && response.type === 'OPEN_NOTICE_IMPORT_RESULT' &&
        response.requestId === requestId &&
        (response.status === 'opened' || response.status === 'unavailable' || response.status === 'failed')
      ) {
        finish(response.status)
      }
    }
    const timeout = window.setTimeout(() => finish('unavailable'), 1800)
    signal.addEventListener('abort', abort, { once: true })
    window.addEventListener('message', receive)
    try {
      window.postMessage({ source: 'bidpatch-web', type: 'OPEN_NOTICE_IMPORT', requestId, mode }, origin)
    } catch {
      finish('failed')
    }
  })
}
