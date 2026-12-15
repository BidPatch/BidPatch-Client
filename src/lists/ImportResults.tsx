import { useEffect, useEffectEvent, useState } from 'react'
import type { ImportItem, ImportOutcome, ImportResult } from '../api/types'
import type { Notice, ViewProps } from '../model'
import { Badge, DetailButton } from './ListShared'
import type { Tone } from './listModel'
import styles from './Lists.module.css'

const statusText = {
  QUEUED: '가져오기 대기 중',
  RUNNING: '공고 확인 중',
  COMPLETED: '가져오기 완료',
  PARTIAL_FAILED: '일부 공고 가져오기 실패',
  FAILED: '가져오기 실패',
}

const outcomeDisplay: Record<ImportOutcome, { label: string; tone: Tone }> = {
  TRACKED: { label: '추적 중', tone: 'green' },
  ALREADY_TRACKED: { label: '이미 추적 중', tone: 'green' },
  SKIPPED_ENDED: { label: '종료로 제외', tone: 'muted' },
  UNVERIFIED: { label: '상태 미확인', tone: 'orange' },
  FAILED: { label: '가져오기 실패', tone: 'orange' },
}

function example(notices: Notice[]): ImportResult {
  return {
    importId: 'demo',
    status: 'COMPLETED',
    items: notices.length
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
      : [],
  }
}

export function ImportResultRow({ item, go }: { item: ImportItem; go: ViewProps['go'] }) {
  const { noticeNumber, confirmedRevision, collectedRevision, outcome, trackedNoticeId } = item
  // Older responses echoed the selected revision in officialRevision.
  const observedRevision = item.observedRevision === undefined && confirmedRevision === undefined && collectedRevision === undefined
    ? item.officialRevision
    : item.observedRevision
  const { label, tone } = outcomeDisplay[outcome] ?? outcomeDisplay.UNVERIFIED
  const noticeLabel = collectedRevision ? `${noticeNumber} · ${collectedRevision}차` : noticeNumber
  const collected = collectedRevision?.padStart(3, '0')
  const confirmed = confirmedRevision?.padStart(3, '0')
  const showConfirmation = confirmedRevision && confirmed !== collected
  const showObservation = observedRevision &&
    observedRevision.padStart(3, '0') !== collected && observedRevision.padStart(3, '0') !== confirmed

  return (
    <div className={styles.importItem}>
      <Badge tone={tone}>{label}</Badge>
      {trackedNoticeId ? (
        <DetailButton onClick={() => go({ page: 'detail', id: trackedNoticeId, tab: 'checklist' })}>
          {noticeLabel}
        </DetailButton>
      ) : (
        <span>{noticeLabel}</span>
      )}
      {showConfirmation && <span>조회에서 확인한 차수 {confirmedRevision}차</span>}
      {showObservation && <span>선택한 차수 {observedRevision}차</span>}
    </div>
  )
}

export default function ImportResults({
  live,
  route,
  go,
  notices,
  lookupImport,
}: Omit<ViewProps, 'now'>) {
  const [id, setId] = useState(route.importId?.trim() ?? '')
  const [request, setRequest] = useState(() => (live && id ? { id } : null))
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState('')
  const lookup = useEffectEvent(async (value: string) => {
    if (!lookupImport) throw new Error('현재 가져오기 결과를 조회할 수 없습니다.')
    return lookupImport(value)
  })

  useEffect(() => {
    if (!request || !live) return
    let cancelled = false
    // Defer the initial lookup so a discarded StrictMode mount makes no request.
    const timer = window.setTimeout(async () => {
      try {
        const response = await lookup(request.id)
        if (!cancelled) setResult(response)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : '결과를 조회하지 못했습니다.')
      } finally {
        if (!cancelled) setRequest(null)
      }
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [request, live])

  const data = live ? result : example(notices)
  return (
    <div className={styles.importResults}>
      <h3>가져오기 결과</h3>
      {live && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (request || !id.trim()) return
            setError('')
            setResult(null)
            setRequest({ id: id.trim() })
          }}
        >
          <input
            aria-label="가져오기 ID"
            placeholder="확장 프로그램에서 받은 가져오기 ID"
            value={id}
            onChange={(event) => setId(event.target.value)}
            disabled={!!request}
          />
          <button className={styles.secondaryButton} type="submit" disabled={!!request || !id.trim()}>
            {request ? '조회 중…' : data?.importId === id.trim() ? '다시 조회' : '결과 조회'}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {data && (
        <div role="status">
          <p>
            <strong>{statusText[data.status]}</strong>
            {live && <> · {data.importId}</>}
          </p>
          {(data.status === 'FAILED' || data.status === 'PARTIAL_FAILED') && (
            <p>{data.failure?.message || '공고별 처리 결과를 확인하세요.'}</p>
          )}
          {(data.status === 'FAILED' || data.status === 'PARTIAL_FAILED') && data.failure?.retryable && (
            <p>실패한 공고는 확장 프로그램에서 상태 확인 후 재시도를 누르세요.</p>
          )}
          {(data.status === 'QUEUED' || data.status === 'RUNNING') && <p>잠시 후 다시 조회하세요.</p>}
          {data.status === 'COMPLETED' && !data.items?.length && <p>가져온 공고가 없습니다.</p>}
          {data.items?.map((item, index) => (
            <ImportResultRow key={item.noticeNumber + ':' + index} item={item} go={go} />
          ))}
        </div>
      )}
    </div>
  )
}
