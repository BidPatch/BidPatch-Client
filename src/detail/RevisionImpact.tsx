import { useId, useState } from 'react'
import { ChevronDown, GitCompare } from 'lucide-react'
import type { Go, Notice, Status } from '../model.ts'
import { previousVersionId, readyForImpact, revisionImpact } from './revisionImpact.ts'
import styles from './RevisionImpact.module.css'

interface Props {
  notice: Notice
  go: Go
  loadPrevious?: (versionId: string) => Promise<Notice | undefined>
}

const labels: Record<Status, string> = {
  MET: '충족',
  NEEDS_UPDATE: '보완 필요',
  MISSING: '검토 파일에서 확인되지 않음',
  CHECK: '직접 확인 필요',
}

const fileNotes = {
  same: '두 검토에 같은 서류를 사용했습니다.',
  different: '검토 서류가 달라 정정만으로 결과가 바뀌었다고 볼 수 없습니다.',
  unknown: '검토한 서류가 같은지 확인할 수 없어 결과가 바뀐 원인을 알 수 없습니다.',
}

export default function RevisionImpact({ notice, go, loadPrevious }: Props) {
  const id = previousVersionId(notice)
  if (!id || !loadPrevious) return null
  const key = JSON.stringify([
    notice.id,
    id,
    notice.versionId,
    notice.reviewId,
    notice.reviewResultId,
    readyForImpact(notice),
  ])
  return <Panel key={key} notice={notice} go={go} loadPrevious={loadPrevious} id={id} />
}

function Panel({ notice, go, loadPrevious, id }: Required<Props> & { id: string }) {
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [previous, setPrevious] = useState<Notice>()
  const ready = readyForImpact(notice)
  async function read() {
    if (loading || !ready) return
    setLoading(true)
    try {
      const value = await loadPrevious(id)
      setPrevious(
        value?.id === notice.id && value.versionId === id && value.version === notice.version - 1
          ? value
          : undefined,
      )
    } catch {
      setPrevious(undefined)
    } finally {
      setLoading(false)
    }
  }
  const result = open && previous && revisionImpact(previous, notice)
  return (
    <section className={styles.panel}>
      <button
        className={styles.toggle}
        aria-controls={panelId}
        aria-expanded={open}
        onClick={() => {
          if (!open && !previous) void read()
          setOpen(!open)
        }}
      >
        <GitCompare size={16} aria-hidden="true" />
        정정 전후 검토 결과 비교
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <div hidden={!open} id={panelId} className={styles.body} aria-live="polite">
        {open &&
          (!ready ? (
            <p>현재 버전의 검토가 완료되면 비교할 수 있어요.</p>
          ) : loading ? (
            <p>이전 버전의 검토 결과를 불러오고 있어요.</p>
          ) : !result || !previous ? (
            <p>
              {previous
                ? '이전 버전에 완료된 검토 결과가 없어요.'
                : '이전 검토 결과를 불러오지 못했어요.'}{' '}
              <button onClick={read}>다시 시도</button>
            </p>
          ) : (
            <>
              <strong>
                V{previous.version} → V{notice.version} ·{' '}
                {result.compared
                  ? `요건 ${result.compared}개 중 ${result.changed.length}개 상태 변경`
                  : '비교 가능한 요건 없음'}
              </strong>
              <p>{fileNotes[result.files]}</p>
              {result.changed.map((pair) => (
                <div key={pair.after.id} className={styles.row}>
                  <strong>{pair.after.title}</strong>
                  <span>
                    {labels[pair.before.status]} → {labels[pair.after.status]}
                  </span>
                  <div>
                    <button
                      onClick={() =>
                        go({
                          page: 'detail',
                          id: notice.id,
                          tab: 'checklist',
                          versionId: id,
                          itemId: pair.before.id,
                        })
                      }
                    >
                      이전 요건 보기
                    </button>
                    <button
                      onClick={() =>
                        go({
                          page: 'detail',
                          id: notice.id,
                          tab: 'checklist',
                          itemId: pair.after.id,
                          versionId: notice.historical ? notice.versionId : undefined,
                          reviewId: notice.reviewId,
                        })
                      }
                    >
                      현재 요건 보기
                    </button>
                  </div>
                </div>
              ))}
              {(result.excludedBefore > 0 || result.excludedAfter > 0) && (
                <p>
                  일대일 연결이나 검토 결과를 확인할 수 없는 이전 요건 {result.excludedBefore}개와 현재
                  요건 {result.excludedAfter}개는 비교에서 제외했어요.
                </p>
              )}
            </>
          ))}
      </div>
    </section>
  )
}
