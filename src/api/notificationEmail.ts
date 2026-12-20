import { ApiError, type Client } from './client.ts'
import type { EmailAction, EmailStatus, NotificationDto, NotificationEmail } from './types.ts'

export const emailStatusLabel: Record<EmailStatus, string> = {
  WAITING_APPROVAL: '승인 대기',
  PENDING: '발송 대기',
  SENDING: '발송 중',
  SENT: '처리 완료',
  REJECTED: '발송 거절',
  CANCELLED: '발송 취소됨',
  FAILED: '발송 실패',
  SKIPPED: '발송 생략',
}

export function emailActions(email: NotificationEmail): EmailAction[] {
  // The server owns the grace period. A retry can also be PENDING but cannot be cancelled.
  const possible: EmailAction[] = []
  if (email.status === 'WAITING_APPROVAL') possible.push('REJECT', 'APPROVE')
  if (email.status === 'PENDING' && email.cancelUntil && Number.isFinite(Date.parse(email.cancelUntil)))
    possible.push('CANCEL')
  return possible.filter((action) => email.allowedActions.includes(action))
}

function checkEmail(item: NotificationDto, email: NotificationEmail) {
  if (
    !email || !Object.hasOwn(emailStatusLabel, email.status) ||
    !Number.isSafeInteger(email.revision) || email.revision < 0 ||
    !Array.isArray(email.allowedActions) || typeof email.simulated !== 'boolean' ||
    !Number.isFinite(Date.parse(email.updatedAt)) ||
    (email.officialRevision != null && typeof email.officialRevision !== 'string') ||
    !email.noticeVersionId || !email.reviewId ||
    email.noticeVersionId !== item.noticeVersionId || email.reviewId !== item.reviewId ||
    ![email.subject, email.textBody, email.maskedRecipient].every((v) => typeof v === 'string' && v.trim())
  ) throw new ApiError(502)
  return email
}

export interface EmailDecision {
  action: EmailAction
  preview: NotificationEmail
}

// A lost PATCH response is ambiguous. Re-read once, never replay a decision automatically.
export async function reviewEmail(
  client: Pick<Client, 'notificationEmail' | 'decideNotificationEmail'>,
  item: NotificationDto,
  decision?: EmailDecision,
) {
  if (item.type !== 'AUTO_REVIEW_ACTION_REQUIRED' || !item.emailStatus) throw new ApiError(404)
  let message = ''
  if (decision) {
    const { action, preview } = decision
    if (!emailActions(checkEmail(item, preview)).includes(action)) throw new ApiError(409)
    try {
      const result = await client.decideNotificationEmail(item.id, action, preview.revision)
      return { email: checkEmail(item, result), message }
    } catch (error) {
      if (!(error instanceof ApiError) || (error.status > 0 && error.status < 500 && error.status !== 409))
        throw error
      message = error.status === 409
        ? '상태가 바뀌어 요청을 적용할 수 없어요. 최신 상태를 확인해 주세요.'
        : '처리 응답을 확인할 수 없어 서버에 저장된 상태를 다시 불러왔어요.'
    }
  }
  return { email: checkEmail(item, await client.notificationEmail(item.id)), message }
}
