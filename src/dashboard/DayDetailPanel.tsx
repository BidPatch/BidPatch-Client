import type { Ref } from 'react'
import { CalendarDays, ChevronRight, FilePenLine, GitCompareArrows, Timer } from 'lucide-react'
import { daysLeft } from '../data'
import type { Go } from '../model'
import { kstDay, kstTime, type CalendarEvent } from './calendarModel'
import s from './Dashboard.module.css'

const dateHeading = new Intl.DateTimeFormat('ko-KR', {
  month: 'long', day: 'numeric', weekday: 'long', timeZone: 'Asia/Seoul',
})
const kinds = {
  REVISION: { label: '정정 발생', Icon: GitCompareArrows },
  SUPPLEMENT: { label: '보완 필요', Icon: FilePenLine },
  DEADLINE: { label: '제출 마감', Icon: Timer },
}

type Props = {
  panelRef: Ref<HTMLElement>
  selected: string
  today: string
  now: string
  events: CalendarEvent[]
  firstUse: boolean
  limited: boolean
  go: Go
}

function Revision({ event, go }: { event: CalendarEvent & { type: 'REVISION' }; go: Go }) {
  const { notice, changes, fromVersionId, toVersionId, comparisonStatus } = event
  const revision = (id: string) => notice.versions?.find((v) => v.id === id)?.officialRevision
  const before = fromVersionId ? revision(fromVersionId) : notice.previousRevision
  const after = toVersionId ? revision(toVersionId) : notice.revision
  return (
    <>
      {before && after && <p className={s.revisions}>{before}차 → {after}차</p>}
      {comparisonStatus !== 'READY' ? (
        <p>{comparisonStatus === 'FAILED' ? '정정 비교 실패' : '정정 비교 중'}</p>
      ) : changes.length ? (
        <ul>{changes.map((change) => <li key={change.id}>{change.summary}</li>)}</ul>
      ) : <p>비교 결과에 세부 변경 사항이 없습니다.</p>}
      <button className={s.action} onClick={() => go({
        page: 'detail', id: notice.id, tab: 'changes',
        versionId: toVersionId !== notice.versionId ? toVersionId : undefined,
        itemId: changes[0]?.id,
      })}>
        변경 비교 보기 <ChevronRight size={15} />
      </button>
    </>
  )
}

function EventDetail({ event, now, go }: { event: CalendarEvent; now: string; go: Go }) {
  const { notice, type, at } = event
  const { label, Icon } = kinds[type]
  const time = kstTime(at)
  return (
    <article className={s.event} data-kind={type}>
      <div className={s.eventMeta}>
        <span className={s.tag}><Icon size={14} />{label}</span>
        {time && <time dateTime={at}>{time}</time>}
      </div>
      <h3>{notice.title}</h3>
      {event.type === 'REVISION' && <Revision event={event} go={go} />}
      {event.type === 'SUPPLEMENT' && (
        <>
          {event.items.map((item) => {
            const remaining = daysLeft(kstDay(item.requirement?.dueAt ?? ''), kstDay(now))
            return (
              <button key={item.id} className={s.item} onClick={() => go({
                page: 'detail', id: notice.id, tab: 'checklist', itemId: item.id,
              })}>
                <span>{item.nextAction || item.title}</span>
                {remaining !== null && remaining > 0 && <small>D-{remaining}</small>}
              </button>
            )
          })}
          <button className={s.action} onClick={() => go({
            page: 'detail', id: notice.id, tab: 'checklist', itemId: event.items[0].id,
          })}>
            체크리스트 보기 <ChevronRight size={15} />
          </button>
        </>
      )}
      {event.type === 'DEADLINE' && (
        <>
          <p>{event.labels.join(' · ')}</p>
          {notice.collectionStatus && notice.collectionStatus !== 'READY' && (
            <p className={s.stale}>이전 수집본 기준입니다. 최신 마감일을 확인하세요.</p>
          )}
          <p className={s.submission}>
            {notice.units.length
              ? '공고 내 제출 완료 표시 ' + notice.units.filter((unit) => unit.markedAt).length +
                '/' + notice.units.length
              : '제출 상태 미확인'}
          </p>
          <button className={s.action} onClick={() => go({
            page: 'detail', id: notice.id, tab: 'submission',
          })}>
            제출 현황 보기 <ChevronRight size={15} />
          </button>
        </>
      )}
    </article>
  )
}

export default function DayDetailPanel({ panelRef, selected, today, now, events, firstUse, limited, go }: Props) {
  return (
    <section className={s.panel} id="day-details" aria-labelledby="day-title" ref={panelRef}>
      <header className={s.panelHeader} aria-live="polite" aria-atomic="true">
        <div>
          <h2 id="day-title">{dateHeading.format(new Date(selected))}</h2>
          {selected === today && <span>오늘</span>}
        </div>
        <p>공고 일정 <b>{events.length}건</b></p>
      </header>
      <div key={selected} className={s.agenda}>
        {events.map((event) => <EventDetail event={event} key={event.id} now={now} go={go} />)}
        {!events.length && (
          <div className={s.empty}>
            <span><CalendarDays size={28} strokeWidth={1.7} /></span>
            {firstUse ? (
              <>
                <h3>첫 공고를 등록해 보세요</h3>
                <p>나라장터 입찰공고번호를 등록하면 정정과 마감 일정을 확인할 수 있어요.</p>
                <button className="bp-primary" onClick={() => go({ page: 'notices', filter: 'import' })}>
                  공고 등록하기
                </button>
              </>
            ) : (
              <p>{limited ? '이 날짜에 확인된 일정이 없습니다.' : '등록된 일정이 없습니다.'}</p>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
