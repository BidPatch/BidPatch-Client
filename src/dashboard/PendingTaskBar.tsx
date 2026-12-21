import { isUrgent, tasksFor } from '../lists/listModel'
import { dateText } from '../data'
import { ArrowRight, ClipboardList, Clock3, Info } from 'lucide-react'
import type { ViewProps } from '../model'
import { pastActiveDeadline } from './calendarModel'
import s from './Dashboard.module.css'

type Props = Pick<ViewProps, 'notices' | 'go' | 'now'> & {
  supplementCount: number
  checkCount: number
  unavailable: string[]
}

export default function PendingTaskBar({ notices, go, now, supplementCount, checkCount, unavailable }: Props) {
  const total = supplementCount + checkCount
  const next = tasksFor(notices)
    .filter(({ notice, deadline }) => isUrgent({ status: notice.status, deadline }, now))
    .sort((a, b) => Date.parse(a.deadline!) - Date.parse(b.deadline!))[0]
  const overdue = notices.filter((n) => pastActiveDeadline(n, now)).length
  const failed = notices.filter((n) => n.phase === 'FAILED' &&
    (n.checklistStatus === 'FAILED' || !n.unavailable?.includes('검토 결과'))).length
  const noUploads = notices.filter((n) => n.status === 'ACTIVE' && n.phase === 'NO_UPLOADS' &&
    !n.unavailable?.includes('검토 결과')).length
  const notRequested = notices.filter((n) => n.status === 'ACTIVE' && n.phase === 'NOT_REQUESTED' &&
    !n.unavailable?.includes('검토 결과')).length
  const running = notices.filter((n) => n.status === 'ACTIVE' &&
    ['QUEUED', 'RUNNING', 'REVIEWING', 'WAITING_FOR_CHECKLIST', 'COLLECTING'].includes(n.phase)).length
  const incomplete = running || failed || unavailable.includes('검토 결과') || unavailable.includes('체크리스트')
  const notes = [
    unavailable.length > 0 && unavailable.join('·') + ' 조회 불가',
    failed > 0 && '조회·분석 실패 ' + failed + '건',
    running > 0 && '수집·검토 중 ' + running + '건',
    overdue > 0 && '마감이 지났지만 진행 중으로 표시되는 공고 ' + overdue + '건',
    notRequested > 0 && '서류 검토 실행 전 ' + notRequested + '건',
    noUploads > 0 && '검토 서류 미등록 ' + noUploads + '건',
  ].filter(Boolean)

  return (
    <section className={s.pending} aria-label="미처리 업무">
      <button className={s.taskLink} onClick={() => go({ page: 'tasks' })}>
        <span className={s.taskIcon}><ClipboardList size={21} /></span>
        <span className={s.taskTotal}>미처리 업무 <b>{!total && incomplete ? '미확인' : total + '건'}</b></span>
        <span className={s.breakdown}>
          {total ? (
            <>
              <span><i className={s.supplement} />보완 필요 <b>{supplementCount}건</b></span>
              <span><i className={s.check} />직접 확인 필요 <b>{checkCount}건</b></span>
            </>
          ) : incomplete ? '일부 공고의 검토 결과를 확인할 수 없어요.' :
            noUploads || notRequested ? '검토한 서류 기준' : '현재 미처리 업무가 없습니다.'}
        </span>
        <span className={s.seeAll}>전체 보기 <ArrowRight size={16} /></span>
      </button>
      {next && (
        <div className={s.notice}>
          <Clock3 size={15} aria-hidden="true" />
          <span>가장 가까운 마감 {dateText(next.deadline)} · {next.item.title}</span>
          <button onClick={() => go({
            page: 'detail', id: next.notice.id, tab: 'checklist', itemId: next.item.id,
          })}>
            요건 바로 보기
          </button>
        </div>
      )}
      {notes.length > 0 && (
        <div className={s.notice} role="status">
          <Info size={15} />
          <span>{notes.join(' · ')} · 확인된 일정과 업무만 표시합니다.</span>
          <button onClick={() => go({ page: 'notices' })}>내 공고 보기</button>
        </div>
      )}
    </section>
  )
}
