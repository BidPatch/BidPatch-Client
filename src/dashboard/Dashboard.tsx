import type { ReactNode } from 'react'
import { ChevronRight, FileQuestion, FileText, PencilLine, SearchCheck } from 'lucide-react'
import { dateText, daysLeft } from '../data'
import type { Notice, Route, ViewProps } from '../model'
import { compareDeadlines, comparisonNote, isUrgent, tasksFor } from '../lists/listModel'
import Illustration from './Illustration'
import s from './Dashboard.module.css'

const issues = {
  NEEDS_UPDATE: { label: '보완 필요', Icon: PencilLine, color: s.orange },
  MISSING: { label: '검토 파일에서 확인되지 않음', Icon: FileQuestion, color: s.orange },
  CHECK: { label: '확인 필요', Icon: SearchCheck, color: s.blue },
}
const phases = {
  COLLECTING: '수집 중',
  REVIEWING: '검토 중',
  FAILED: '분석 실패',
  NO_UPLOADS: '검토 서류 없음',
  WAITING_FOR_CHECKLIST: '체크리스트 준비 중',
  NOT_REQUESTED: '검토 실행 전',
  QUEUED: '검토 대기 중',
  RUNNING: '검토 중',
}

function statusText(n: Notice) {
  if (n.collectionStatus === 'QUEUED') return '원본 수집 대기'
  if (n.collectionStatus === 'RUNNING') return '원본 수집 중'
  if (n.collectionStatus === 'FAILED') return '원본 수집 실패'
  if (n.phase !== 'READY') return phases[n.phase]
  return { ACTIVE: '진행 중', ENDED: '종료', UNKNOWN: '상태 미확인' }[n.status]
}

function Panel({
  title,
  more,
  children,
  count,
}: {
  title: string
  more: () => void
  children: ReactNode
  count?: number
}) {
  return (
    <section className={s.panel} aria-label={title}>
      <div className={s.heading}>
        <h2>
          {title}
          {count != null && <span>{count}</span>}
        </h2>
        <button onClick={more} aria-label={title + ' 전체 보기'}>
          전체 보기 <ChevronRight size={15} />
        </button>
      </div>
      {children}
    </section>
  )
}

function Due({ deadline, now }: { deadline: string | null; now: string }) {
  const days = daysLeft(deadline, now)
  if (days === null) return <span className={s.sub}>마감 미확인</span>
  return (
    <span className={s.due}>
      <strong className={days <= 3 ? s.orange : s.violet}>
        {deadline && Date.parse(deadline) < Date.parse(now)
          ? '기한 경과'
          : days === 0
            ? 'D-Day'
            : 'D-' + days}
      </strong>
      <span className={s.sub}>{dateText(deadline)}</span>
    </span>
  )
}

function Progress({ notice }: { notice: Notice }) {
  if (notice.phase !== 'READY' || !notice.items.length) return null
  const met = notice.items.filter((i) => i.status === 'MET').length
  return (
    <span className={s.progress}>
      요건 충족 {met}/{notice.items.length}
      <progress aria-label="요건 충족" max={notice.items.length} value={met} />
    </span>
  )
}

function deadlineTime(n: Notice) {
  return n.deadline ? Date.parse(n.deadline) : Infinity
}

export default function Dashboard({ notices, now, go }: ViewProps) {
  const active = notices
    .filter((n) => n.status === 'ACTIVE')
    .sort((a, b) => deadlineTime(a) - deadlineTime(b))
  const upcoming = active.filter((n) => n.deadline && deadlineTime(n) >= Date.parse(now))
  const urgent = active.filter((n) => isUrgent(n, now))
  const tasks = tasksFor(active)
    .sort(compareDeadlines)
    .map(({ notice: n, item, deadline }) => ({
      n,
      item,
      deadline,
      issue: issues[item.status],
    }))
  const changes = notices
    .flatMap((n) => n.changes.map((change) => ({ n, change })))
    .sort((a, b) => Date.parse(b.change.detectedAt) - Date.parse(a.change.detectedAt))
  const mine = [...active, ...notices.filter((n) => n.status !== 'ACTIVE')]
  const metrics = [
    ['진행 중 공고', active.length, 'folder', { page: 'notices', filter: 'active' }],
    ['오늘 할 일', tasks.length, 'clipboard', { page: 'tasks' }],
    ['마감 임박', urgent.length, 'calendar', { page: 'notices', filter: 'urgent' }],
    ['공고 정정', changes.length, 'edits', { page: 'changes' }],
  ] as const
  const open = (n: Notice, target: Pick<Route, 'tab' | 'itemId'> = {}) =>
    go({ page: 'detail', id: n.id, tab: 'checklist', ...target })
  const comparison = comparisonNote(notices)
  const incomplete = notices.some((n) => n.phase !== 'READY')

  return (
    <div className={s.home}>
      <div className={s.metrics}>
        {metrics.map(([label, count, name, route]) => (
          <button key={name} className={s[name]} onClick={() => go(route)}>
            <span>
              {label}
              {name === 'calendar' && <small>3일 이내</small>}
            </span>
            <span className={s.value}>
              {count}
              <span>건</span>
            </span>
            <Illustration name={name} />
          </button>
        ))}
      </div>
      {!notices.length ? (
        <section className={s.welcome}>
          <h2>첫 공고를 등록해 보세요</h2>
          <p>나라장터 입찰공고번호를 등록하면 준비할 서류와 마감 일정을 여기에서 확인할 수 있어요.</p>
          <button onClick={() => go({ page: 'notices', filter: 'import' })}>공고 등록하기</button>
        </section>
      ) : (
        <div className={s.grid}>
          <Panel title="오늘 할 일" count={tasks.length} more={() => go({ page: 'tasks' })}>
            {tasks.slice(0, 4).map(({ n, item, deadline, issue }) => (
              <button
                key={n.id + ':' + item.id}
                className={s.row}
                onClick={() => open(n, { itemId: item.id })}
              >
                <span
                  className={s.icon + ' ' + issue.color}
                  role="img"
                  aria-label={issue.label}
                  title={issue.label}
                >
                  <issue.Icon size={19} />
                </span>
                <span className={s.copy}>
                  <strong>{item.nextAction || item.title}</strong>
                  <span className={s.sub}>{n.title}</span>
                </span>
                <Due deadline={deadline} now={now} />
                <ChevronRight className={s.arrow} size={17} />
              </button>
            ))}
            {!tasks.length && (
              <p className={s.empty}>
                {incomplete
                  ? '검토가 끝난 진행 중 공고에 할 일이 없습니다.'
                  : '현재 확인할 할 일이 없습니다.'}
              </p>
            )}
          </Panel>
          <Panel title="다가오는 마감" more={() => go({ page: 'notices', filter: 'active' })}>
            {upcoming.slice(0, 4).map((n) => (
              <button key={n.id} className={s.row} onClick={() => open(n)}>
                <span className={s.copy}>
                  <strong>{n.title}</strong>
                  <span className={s.sub}>{n.agency}</span>
                </span>
                <Due deadline={n.deadline} now={now} />
              </button>
            ))}
            {!upcoming.length && <p className={s.empty}>예정된 마감 일정이 없습니다.</p>}
          </Panel>
          <Panel title="내 공고" more={() => go({ page: 'notices' })}>
            {mine.slice(0, 3).map((n) => (
              <button key={n.id} className={s.row} onClick={() => open(n)}>
                <FileText className={s.file} size={19} />
                <span className={s.copy}>
                  <strong>{n.title}</strong>
                  <span className={s.sub}>
                    {n.agency} · {n.revision ? n.revision + '차' : '차수 미확인'}
                  </span>
                </span>
                <Progress notice={n} />
                <span className={s.meta}>
                  {statusText(n)}
                  <span className={s.sub}>{dateText(n.deadline)}</span>
                </span>
              </button>
            ))}
          </Panel>
          <Panel title="최근 정정" more={() => go({ page: 'changes' })}>
            {changes.slice(0, 3).map(({ n, change }) => (
              <button
                key={n.id + ':' + change.id}
                className={s.row}
                onClick={() => open(n, { tab: 'changes', itemId: change.id })}
              >
                <span className={s.copy}>
                  <strong>{change.summary}</strong>
                  <span className={s.sub}>{n.title}</span>
                </span>
                <span className={s.meta}>
                  {change.category}
                  <span className={s.sub}>{dateText(change.detectedAt)}</span>
                </span>
              </button>
            ))}
            {comparison && <p className={s.empty}>{comparison}</p>}
            {!comparison && !changes.length && (
              <p className={s.empty}>
                {incomplete ? '현재 확인된 정정이 없습니다.' : '공고에 정정 내역이 없습니다.'}
              </p>
            )}
          </Panel>
        </div>
      )}
    </div>
  )
}
