import type { ImportItem, ImportResult } from '../api/types'
import type { NoticeRegistration } from '../api/useNoticeRegistration'
import type { Go, Notice } from '../model'
import list from './Lists.module.css'
import styles from './Registration.module.css'

function example(notices: Notice[]): ImportItem[] {
  return notices.length
    ? [
        {
          noticeNumber: notices[0].number,
          collectedRevision: notices[0].revision,
          outcome: 'TRACKED',
          trackedNoticeId: notices[0].id,
        },
        { noticeNumber: 'R26BK00000007', outcome: 'SKIPPED_ENDED' },
        { noticeNumber: 'R26BK00000008', outcome: 'UNVERIFIED' },
      ]
    : []
}

function outcomeText(item: ImportItem, code?: string | null) {
  switch (item.outcome) {
    case 'TRACKED':
      return '내 공고에 등록했어요.'
    case 'ALREADY_TRACKED':
      return '이미 추적 중인 공고예요.'
    case 'SKIPPED_ENDED':
      if (item.trackedNoticeId) return '추적 등록 후 공고가 마감되거나 취소되어 최신 원문을 수집하지 못했어요.'
      return '마감되었거나 취소된 공고라 등록하지 않았어요.'
    case 'UNVERIFIED':
      if (item.trackedNoticeId) {
        return code === 'NOTICE_NOT_FOUND'
          ? '추적 등록 후 나라장터에서 공고를 다시 찾지 못했어요.'
          : '추적 등록 후 공고의 진행 상태를 확인하지 못했어요.'
      }
      return code === 'NOTICE_NOT_FOUND'
        ? '해당 번호의 공고를 찾지 못했어요.'
        : '공고의 진행 상태를 확인할 수 없어요.'
    case 'FAILED':
      if (item.trackedNoticeId) return '추적 중이지만 최신 원문을 수집하지 못했어요.'
      if (code === 'AUTHENTICATION_FAILED' || code === 'G2B_NOT_CONFIGURED' || code === 'CONFIGURATION_REQUIRED') {
        return '나라장터 연동 설정을 확인해야 해요.'
      }
      if (code === 'STALE_REVISION' || code === 'UPSTREAM_UNAVAILABLE' || code === 'G2B_TIMEOUT') {
        return '나라장터 응답이 늦거나 최신 차수가 아직 확인되지 않아요.'
      }
      return '공고를 등록하지 못했어요.'
  }
}

function revisionText(item: ImportItem, notice?: Notice) {
  // Legacy responses used officialRevision for the user's selection, not a saved original.
  const legacy = item.observedRevision === undefined &&
    item.confirmedRevision === undefined && item.collectedRevision === undefined
  const format = (raw?: string | null) => raw?.trim() ? raw.trim().padStart(3, '0') : null
  const observed = format(legacy ? item.officialRevision : item.observedRevision)
  const confirmed = format(item.confirmedRevision)
  const stored = format(item.collectedRevision) ?? format(notice?.revision)
  const parts = [item.noticeNumber]
  if (confirmed && stored && confirmed !== stored) {
    parts.push(`${confirmed}차 확인`, `${stored}차 원문 보관 중`)
  } else if (stored) {
    parts.push(`${stored}차 원문 보관 중`)
  } else if (confirmed) {
    parts.push(`조회에서 확인한 차수 ${confirmed}차`)
  }
  if (observed && observed !== confirmed && observed !== stored) parts.push(`선택한 차수 ${observed}차`)
  return parts.join(' · ')
}

interface RowProps {
  item: ImportItem
  go: Go
  notice?: Notice
  code?: string
  onRetry?: () => void
  retryLabel?: string
  onEdit?: () => void
}

export function ImportResultRow({ item, go, notice, code, onRetry, retryLabel, onEdit }: RowProps) {
  const { outcome, trackedNoticeId } = item
  const success = outcome === 'TRACKED' || outcome === 'ALREADY_TRACKED'
  const reason = item.reasonCode ?? code
  return (
    <div className={styles.feedback} data-tone={success ? 'success' : 'warning'}>
      <div>
        <strong>{outcomeText(item, reason)}</strong>
        {notice && notice.title !== item.noticeNumber && <p>{notice.title} · {notice.agency}</p>}
        <p>{revisionText(item, notice)}</p>
        {outcome === 'UNVERIFIED' && (
          <p>{!trackedNoticeId && reason === 'NOTICE_NOT_FOUND'
            ? '참조번호를 복사했거나 오타가 있는지 확인해 주세요.'
            : '나라장터에서 진행 상태를 확인해 주세요.'}</p>
        )}
      </div>
      {trackedNoticeId && (
        <button
          type="button"
          className={list.secondaryButton}
          onClick={() => go({ page: 'detail', id: trackedNoticeId, tab: 'checklist' })}
        >
          상세 보기
        </button>
      )}
      {onRetry && <button type="button" className={list.secondaryButton} onClick={onRetry}>{retryLabel}</button>}
      {onEdit && !trackedNoticeId && (outcome === 'SKIPPED_ENDED' || outcome === 'UNVERIFIED') && (
        <button type="button" className={list.secondaryButton} onClick={onEdit}>
          {outcome === 'SKIPPED_ENDED' ? '다른 번호 입력' : '번호 수정'}
        </button>
      )}
    </div>
  )
}

interface Props {
  notices: Notice[]
  registration?: NoticeRegistration
  go: Go
  onEdit: () => void
}

function retryable(item: ImportItem, result?: ImportResult) {
  if (item.outcome !== 'FAILED' || !result?.failure?.retryable) return false
  // Multi-item links share one failure record. Never retry an unrelated row.
  if (item.reasonCode && result.failure.code) return item.reasonCode === result.failure.code
  return result.items?.filter((row) => row.outcome === 'FAILED').length === 1
}

export default function ImportResults({ registration, go, notices, onEdit }: Props) {
  const result = registration?.result
  const items = registration ? result?.items : example(notices)
  const editable = registration && !registration.readOnly && !registration.locked && !registration.pending
  return (
    <div role="status" className={styles.results}>
      {registration?.message && (
        <div className={styles.feedback}>
          <strong>{registration.message}</strong>
          {registration.endLookup && (
            <button
              type="button"
              className={list.secondaryButton}
              onClick={() => {
                registration.endLookup?.()
                onEdit()
              }}
            >
              조회를 끝내고 다른 번호 입력
            </button>
          )}
          {registration.action && (
            <button type="button" className={list.secondaryButton} onClick={registration.recover} disabled={registration.pending}>
              {registration.action}
            </button>
          )}
        </div>
      )}
      {result?.status === 'PARTIAL_FAILED' && <strong>일부 공고를 등록하지 못했어요. 공고별 결과를 확인해 주세요.</strong>}
      {items?.map((item, index) => {
        const canRetry = registration && !registration.listError && !registration.pending && retryable(item, result)
        return (
          <ImportResultRow
            key={item.noticeNumber + ':' + index}
            item={item}
            notice={notices.find((notice) => notice.id === item.trackedNoticeId && notice.number === item.noticeNumber)}
            go={go}
            code={items.length === 1 ? result?.failure?.code : undefined}
            onEdit={editable ? onEdit : undefined}
            onRetry={canRetry ? () => {
              if (registration.readOnly) go({ page: 'notices', filter: 'import', noticeNumber: item.noticeNumber })
              else registration.retryItem(item)
            } : undefined}
            retryLabel={registration?.readOnly ? '번호로 등록' : item.trackedNoticeId ? '원문 다시 수집' : '다시 등록 시도'}
          />
        )
      })}
      {registration?.listError && (
        <div className={styles.feedback} data-tone="warning">
          <strong>목록을 갱신하지 못했어요. 등록 결과는 유지됩니다.</strong>
          <button className={list.secondaryButton} type="button" onClick={registration.refresh} disabled={registration.pending}>
            목록 다시 불러오기
          </button>
        </div>
      )}
    </div>
  )
}
