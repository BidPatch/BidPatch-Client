import type { Doc, Notice } from '../model.ts'
import { ApiError, live } from './client.ts'
import { mergeItems } from './notices.ts'
import type { ReviewDemoResponse } from './types.ts'

export const reviewDemoBase = live
  ? ''
  : (import.meta.env?.VITE_REVIEW_DEMO_API_BASE_URL?.trim().replace(/\/+$/, '') ?? '')
export const reviewDemoNoticeId = 'system'

const maxPollRetries = 3

export function shouldRetryReviewPoll(error: unknown, retries: number) {
  return (
    retries < maxPollRetries &&
    error instanceof ApiError &&
    error.code !== 'INVALID_RESPONSE' &&
    (error.status === 0 ||
      error.status === 408 ||
      error.status === 429 ||
      (error.status >= 500 && error.status < 600))
  )
}

export function reviewDemoView(response: ReviewDemoResponse) {
  if (!response.started) return undefined
  const { checklist, review } = response
  if (checklist.noticeVersionId !== review.noticeVersionId) throw new ApiError(502)
  const documents: Doc[] = response.documents.map((file) => ({
    id: file.id,
    name: file.fileName,
    uploadedAt: file.uploadedAt,
    size: file.sizeBytes,
    replacesDocumentId: file.replacesDocumentId ?? undefined,
    current: file.isCurrent,
  }))
  const view = {
    phase: review.status,
    failure: review.failure?.message,
    checklistStatus: checklist.status,
    documents,
    reviewDocumentIds: review.result?.documentIds,
    items: mergeItems(checklist, review, documents, (proof) => ({
      ...proof,
      attachmentId: proof.attachmentId ?? undefined,
      file: proof.attachmentId ? '공고 첨부 ' + proof.attachmentId : '공고 원문',
    })),
  } satisfies Partial<Notice>
  return view
}
