export interface UploadTransfer {
  signal: AbortSignal
  progress: (percent: number) => void
}

// Upload progress is exposed by XMLHttpRequest. The caller still owns authentication and retries.
export function sendFile(
  url: string,
  headers: Headers,
  body: FormData,
  signal: AbortSignal,
  progress: UploadTransfer['progress'],
) {
  return new Promise<Response>((resolve, reject) => {
    signal.throwIfAborted()
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    headers.forEach((value, key) => xhr.setRequestHeader(key, value))
    const abort = () => xhr.abort()
    let timer: number
    const resetTimeout = () => {
      clearTimeout(timer)
      timer = window.setTimeout(abort, 90000)
    }
    const cleanup = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
    let sent = false
    const confirm = () => {
      if (sent) return
      sent = true
      resetTimeout()
      progress(100)
    }
    xhr.upload.onprogress = (event) => {
      if (sent) return
      resetTimeout()
      if (!event.lengthComputable || !event.total) return
      if (event.loaded >= event.total) confirm()
      else progress(Math.floor((event.loaded / event.total) * 100))
    }
    // load also fires when the browser cannot compute the multipart body length.
    // loadend would incorrectly include an aborted upload.
    xhr.upload.onload = confirm
    xhr.onloadend = cleanup
    xhr.onabort = xhr.onerror = () => reject(new Error('Upload interrupted'))
    xhr.onload = () => {
      if (!xhr.status) return reject(new Error('Missing upload status'))
      const retryAfter = xhr.getResponseHeader('Retry-After')
      resolve(
        new Response([204, 205, 304].includes(xhr.status) ? null : xhr.responseText, {
          status: xhr.status,
          headers: retryAfter ? { 'Retry-After': retryAfter } : {},
        }),
      )
    }
    progress(0)
    xhr.send(body)
    signal.addEventListener('abort', abort, { once: true })
    resetTimeout()
  })
}
