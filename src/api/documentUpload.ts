import { ApiError, type Client } from './client.ts'

export type DocumentUpload = Readonly<{
  id: string
  file: File
  replacesId?: string
  key: string
}>

export type PendingUpload = {
  request: DocumentUpload
  cancelled: boolean
  checks: number
}

export type Transfer = { name: string } & (
  | { phase: 'UPLOADING'; percent: number; cancel: () => void }
  | { phase: 'CONFIRMING' | 'SYNCING' }
)

// A retry reuses the logical request, but never a previous attempt's abort signal.
export async function sendDocument(
  client: Pick<Client, 'upload'>,
  request: DocumentUpload,
  report: (transfer: Transfer) => void,
): Promise<PendingUpload | undefined> {
  const { id, file, replacesId, key } = request
  const { name } = file
  const controller = new AbortController()
  let cancellable = true
  function cancel() {
    // A click queued before React hides the button must not abort a completed body.
    if (cancellable) controller.abort()
  }
  try {
    const receipt = await client.upload(id, file, replacesId, key, {
      signal: controller.signal,
      progress(percent) {
        cancellable = percent < 100
        report(cancellable
          ? { name, phase: 'UPLOADING', percent, cancel }
          : { name, phase: 'CONFIRMING' })
      },
    })
    if (!receipt?.document?.id) throw new ApiError(502)
    report({ name, phase: 'SYNCING' })
    return undefined
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    const cancelled = error.code === 'UPLOAD_CANCELLED'
    if (!cancelled && error.status !== 0 && error.status !== 408 && error.status < 500) throw error
    // The server may still commit. A filename match on a later GET is not a receipt.
    return { request, cancelled, checks: 0 }
  } finally {
    cancellable = false
  }
}
