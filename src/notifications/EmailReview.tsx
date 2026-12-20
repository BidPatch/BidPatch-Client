import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, RefreshCw } from 'lucide-react'
import { ApiError } from '../api/client'
import { emailActions, emailStatusLabel, type EmailDecision } from '../api/notificationEmail'
import { formatNotificationTime } from '../api/notifications'
import type { EmailAction, NotificationDto, NotificationEmail } from '../api/types'
import type { NotificationsController } from '../api/useNotifications'
import type { Go } from '../model'
import styles from './EmailReview.module.css'

const labels = { APPROVE: '발송 승인', REJECT: '발송 거절', CANCEL: '발송 취소' }

const skipReasons = new Map([
  ['EXPIRED', '발송 기한이 지났어요.'],
  ['DELIVERY_MODE_CHANGED', '메일 발송 환경이 변경됐어요.'],
  ['MISSING_APPROVAL', '발송 승인을 확인할 수 없어 보내지 않았어요.'],
  ['NO_NOTIFICATION', '연결된 알림을 찾을 수 없어 보내지 않았어요.'],
  ['NOTIFICATION_CHANGED', '연결된 알림이 변경돼 보내지 않았어요.'],
  ['USER_NOT_FOUND', '수신 계정을 확인할 수 없어 보내지 않았어요.'],
  ['NOTIFICATIONS_DISABLED', '이메일 알림 수신이 해제됐어요.'],
  ['RECIPIENT_CHANGED', '받는 주소가 바뀌었어요.'],
  ['UNTRACKED', '공고 추적을 해제했어요.'],
  ['REVIEW_NO_LONGER_APPLICABLE', '이 검토는 더 이상 보완 안내 대상이 아니에요.'],
  ['DRAFT_CHANGED', '검토한 메일 내용이 변경됐어요.'],
])

function guidance(email: NotificationEmail) {
  switch (email.status) {
    case 'WAITING_APPROVAL':
      if (!emailActions(email).length) return '현재 승인하거나 거절할 수 없는 메일이에요.'
      return '승인 후 30초 동안 취소할 수 있어요. 거절하면 이 메일은 보내지 않아요.'
    case 'PENDING':
      if (email.cancelUntil && emailActions(email).includes('CANCEL')) {
        const until = new Date(email.cancelUntil).toLocaleTimeString('ko-KR', {
          timeZone: 'Asia/Seoul', hour12: false,
        })
        return `승인했어요. 한국 시간 ${until} 전까지 취소할 수 있어요.`
      }
      return '발송을 기다리고 있어요. 지금은 취소할 수 없어요.'
    case 'SENDING': return '발송을 시작해 취소할 수 없어요.'
    case 'SENT': return email.simulated ? '모의 발송을 마쳤어요.' : '메일을 발송했어요.'
    case 'FAILED': return '메일을 보내지 못했어요. 관련 검토에서 보완할 항목을 확인하세요.'
    case 'CANCELLED': return '승인한 메일의 발송을 취소했어요.'
    case 'REJECTED': return '발송을 거절했어요. 이 메일은 보내지 않아요.'
    case 'SKIPPED': return skipReasons.get(email.reasonCode ?? '') ?? '발송 조건이 바뀌어 이 메일은 보내지 않아요.'
  }
}

export function EmailPreview({
  email, trackedNoticeId, busy, decide, go,
}: {
  email: NotificationEmail
  trackedNoticeId: string | null
  busy: boolean
  decide: (action: EmailAction) => void
  go: Go
}) {
  const actions = emailActions(email)
  return (
    <>
      <div className={styles.status} role="status">
        <strong>{emailStatusLabel[email.status]}</strong>
        <span>{formatNotificationTime(email.updatedAt)} 기준</span>
      </div>
      {email.simulated && (
        <p className={styles.simulation} id="email-simulation">모의 발송 · 실제 메일은 전송되지 않아요.</p>
      )}
      <div className={styles.preview}>
        <div className={styles.meta}>
          <span>공식 차수 {email.officialRevision ?? '미확인'}</span>
          {trackedNoticeId && (
            <button type="button" disabled={busy} onClick={() => go({
              page: 'detail', id: trackedNoticeId, tab: 'checklist',
              versionId: email.noticeVersionId, reviewId: email.reviewId,
            })}>
              관련 검토 보기 <ChevronRight size={15} />
            </button>
          )}
        </div>
        <h3>{email.subject}</h3>
        <div className={styles.recipient} id="email-recipient">
          받는 사람 <strong>본인 · {email.maskedRecipient}</strong>
          <div>발주기관이나 다른 사람에게는 보내지 않아요.</div>
        </div>
        <div className={styles.body} role="region" aria-label="메일 본문 미리보기" tabIndex={0}>
          {email.textBody}
        </div>
      </div>
      <p className={styles.note} id="email-guidance" role="status">{guidance(email)}</p>
      {actions.length > 0 && (
        <div className={styles.actions} role="group" aria-label="본인에게만 보낼 메일 발송 결정">
          {actions.map((action) => (
            <button type="button" key={action} disabled={busy} onClick={() => decide(action)}
              aria-describedby={`email-recipient ${email.simulated ? 'email-simulation ' : ''}email-guidance`}
              className={action === 'APPROVE' ? styles.approve : undefined}>
              {action === 'APPROVE' && <Check size={16} />}
              {labels[action]}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export default function EmailReview({
  item, request, back, go,
}: {
  item: NotificationDto
  request: NotificationsController['email']
  back: () => void
  go: Go
}) {
  const [email, setEmail] = useState<NotificationEmail>()
  const [message, setMessage] = useState('')
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(true)
  const lock = useRef(false)
  const refreshedUntil = useRef<string | null>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const load = useCallback(async (decision?: EmailDecision) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try {
      const result = await request(item, decision)
      setEmail(result.email)
      setMessage(result.message)
    } catch (error) {
      setEmail(undefined)
      const notFound = error instanceof ApiError && error.status === 404
      setMissing(notFound)
      setMessage(notFound ? '이 알림에서 확인할 수 있는 메일이 없어요.'
        : error instanceof ApiError ? error.message : '메일 상태를 확인할 수 없어요.')
    } finally {
      setBusy(false)
      lock.current = false
    }
  }, [item, request])

  useEffect(() => {
    backButton.current?.focus()
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  // A slow response can arrive after the deadline. Re-read once even then, and
  // avoid a refresh loop if the device clock is ahead of the server.
  useEffect(() => {
    const until = email?.cancelUntil
    if (!until || refreshedUntil.current === until || !emailActions(email).includes('CANCEL')) return
    const delay = Math.max(0, Date.parse(until) - Date.now())
    const timer = window.setTimeout(() => {
      refreshedUntil.current = until
      void load()
    }, delay + 100)
    return () => window.clearTimeout(timer)
  }, [email, load])

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <button type="button" ref={backButton} onClick={back}>
          <ArrowLeft size={16} /> 알림 목록
        </button>
        {!missing && (
          <button type="button" disabled={busy} onClick={() => void load()}>
            <RefreshCw size={14} /> 상태 새로고침
          </button>
        )}
      </div>
      {message && <p role="alert" className={styles.message}>{message}</p>}
      {busy && <p role="status">{email ? '상태를 확인하고 있어요.' : '메일을 불러오고 있어요.'}</p>}
      {email && (
        <EmailPreview email={email} trackedNoticeId={item.trackedNoticeId} go={go} busy={busy}
          decide={(action) => void load({ action, preview: email })} />
      )}
    </div>
  )
}
