import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowRight,
  BellRing,
  Blocks,
  CheckCheck,
  ClipboardList,
  Clock3,
  FileClock,
  FileText,
  FolderOpen,
  History,
  Info,
  ListChecks,
  MonitorUp,
  Puzzle,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react'
import ImportResults from './ImportResults'
import { requestNoticeImport } from './noticeImportBridge'
import type { ImportLaunchResult } from './noticeImportBridge'
import type { ViewProps, Notice } from '../model'
import { dateText } from '../data'
import { baseUrl } from '../api/client'
import {
  Badge,
  Deadline,
  DetailButton,
  EmptyState,
  ListHeading,
  ListToolbar,
  ResultCount,
  Summary,
} from './ListShared'
import type { FilterOption, SortOption } from './ListShared'
import {
  changesFor,
  compareDeadlines,
  comparisonNote,
  documentsFor,
  extensionOf,
  fileSize,
  isUrgent,
  itemLabels,
  itemTones,
  matches,
  needsAttention,
  noticeState,
  phaseText,
  tasksFor,
} from './listModel'
import type { ChangeRow, DocumentRow, ListPage, TaskRow } from './listModel'
import styles from './Lists.module.css'

const importMode = baseUrl === 'http://127.0.0.1:8788/api/v1' ? 'demo' : 'live'

const configs: Record<
  ListPage,
  { title: string; detail: string; placeholder: string; sorts: SortOption[] }
> = {
  notices: {
    title: '추적 중인 공고',
    detail: '공고별 진행 상태와 남은 요건을 확인하세요.',
    placeholder: '공고명, 기관, 공고번호 검색',
    sorts: [
      { value: 'deadline', label: '진행·마감순' },
      { value: 'name', label: '공고명 순' },
      { value: 'attention', label: '확인 필요 우선' },
    ],
  },
  changes: {
    title: '공고의 달라진 내용',
    detail: '변경 전후의 근거를 비교하고, 연결된 요건을 확인하세요.',
    placeholder: '변경 내용, 공고명 검색',
    sorts: [
      { value: 'recent', label: '최근 확인 순' },
      { value: 'oldest', label: '오래된 순' },
      { value: 'deadline', label: '마감 가까운 순' },
    ],
  },
  tasks: {
    title: '확인이 필요한 요건',
    detail: '체크리스트가 준비된 진행 공고의 남은 항목입니다.',
    placeholder: '요건, 공고명, 조치 내용 검색',
    sorts: [
      { value: 'deadline', label: '마감 가까운 순' },
      { value: 'priority', label: '보완 상태순' },
      { value: 'name', label: '요건명 순' },
    ],
  },
  documents: {
    title: '공고별 검토 서류',
    detail: '현재 파일과 교체 이력을 확인하고 공고 상세에서 관리하세요.',
    placeholder: '파일명, 공고명 검색',
    sorts: [
      { value: 'recent', label: '최근 추가 순' },
      { value: 'oldest', label: '오래된 순' },
      { value: 'name', label: '파일명 순' },
    ],
  },
}

export default function Lists(props: ViewProps) {
  const page = (
    ['notices', 'changes', 'tasks', 'documents'].includes(props.route.page)
      ? props.route.page
      : 'notices'
  ) as ListPage
  return <ListView key={`${page}:${props.route.filter ?? ''}`} {...props} page={page} />
}

function ListView({
  notices,
  go,
  route,
  now,
  page,
  live,
  lookupImport,
}: ViewProps & { page: ListPage }) {
  const initialFilter =
    page === 'notices' && ['active', 'urgent'].includes(route.filter ?? '') ? route.filter! : 'all'
  const [filter, setFilter] = useState(initialFilter)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(configs[page].sorts[0].value)
  const [openingImport, setOpeningImport] = useState(false)
  const [importFeedback, setImportFeedback] = useState<Exclude<ImportLaunchResult, 'opened'> | null>(null)
  const importRequest = useRef<AbortController | null>(null)
  useEffect(() => () => importRequest.current?.abort(), [])

  function openImport() {
    if (importRequest.current) return
    const request = new AbortController()
    importRequest.current = request
    setOpeningImport(true)
    setImportFeedback(null)
    void requestNoticeImport(importMode, request.signal).catch(() => 'failed' as const).then((result) => {
      if (request.signal.aborted) return
      importRequest.current = null
      setOpeningImport(false)
      setImportFeedback(result === 'opened' ? null : result)
    })
  }

  function closeImportGuide() {
    setImportFeedback(null)
    if (route.filter === 'import') go({ page: 'notices' })
  }

  const tasks = useMemo(() => tasksFor(notices), [notices])
  const changes = useMemo(() => changesFor(notices), [notices])
  const documents = useMemo(() => documentsFor(notices), [notices])
  const config = configs[page]
  const filtered = filter !== 'all' || query.trim().length > 0
  const reset = () => {
    setFilter('all')
    setQuery('')
  }
  const countNotices = (test: (notice: Notice) => boolean) => notices.filter(test).length
  const urgentCount = countNotices((notice) => isUrgent(notice, now))
  const filters: FilterOption[] =
    page === 'notices'
      ? [
          { value: 'all', label: '전체', count: notices.length },
          {
            value: 'active',
            label: '진행 중',
            count: countNotices((notice) => notice.status === 'ACTIVE'),
          },
          { value: 'attention', label: '확인 필요', count: countNotices(needsAttention) },
          { value: 'urgent', label: '마감 임박', count: urgentCount },
          { value: 'ended', label: '종료', count: countNotices((notice) => notice.status === 'ENDED') },
        ]
      : page === 'changes'
        ? [
            { value: 'all', label: '전체', count: changes.length },
            ...(['요건 변경', '마감 변경', '첨부 변경', '일반 변경'] as const).map((category) => ({
              value: category,
              label: category,
              count: changes.filter((row) => row.change.category === category).length,
            })),
          ]
        : page === 'tasks'
          ? [
              { value: 'all', label: '전체', count: tasks.length },
              {
                value: 'NEEDS_UPDATE',
                label: '보완 필요',
                count: tasks.filter((row) => row.item.status === 'NEEDS_UPDATE').length,
              },
              {
                value: 'MISSING',
                label: '파일에서 미확인',
                count: tasks.filter((row) => row.item.status === 'MISSING').length,
              },
              {
                value: 'CHECK',
                label: '직접 확인',
                count: tasks.filter((row) => row.item.status === 'CHECK').length,
              },
            ]
          : [
              { value: 'all', label: '전체', count: documents.length },
              {
                value: 'current',
                label: '현재 파일',
                count: documents.filter((row) => !row.replaced).length,
              },
              {
                value: 'previous',
                label: '이전 파일',
                count: documents.filter((row) => row.replaced).length,
              },
            ]

  const visibleNotices = notices
    .filter((notice) => {
      const inFilter =
        filter === 'all' ||
        (filter === 'active' && notice.status === 'ACTIVE') ||
        (filter === 'attention' && needsAttention(notice)) ||
        (filter === 'urgent' && isUrgent(notice, now)) ||
        (filter === 'ended' && notice.status === 'ENDED')
      return inFilter && matches(query, [notice.title, notice.agency, notice.number, notice.revision])
    })
    .sort((left, right) => {
      if (sort === 'name') return left.title.localeCompare(right.title, 'ko')
      if (sort === 'attention')
        return (
          Number(needsAttention(right)) - Number(needsAttention(left)) || compareDeadlines(left, right)
        )
      const statusOrder = { ACTIVE: 0, UNKNOWN: 1, ENDED: 2 }
      return statusOrder[left.status] - statusOrder[right.status] || compareDeadlines(left, right)
    })
  const visibleChanges = changes
    .filter(
      ({ notice, change }) =>
        (filter === 'all' || change.category === filter) &&
        matches(query, [
          notice.title,
          notice.agency,
          notice.number,
          change.summary,
          change.category,
          change.before.excerpt,
          change.after.excerpt,
        ]),
    )
    .sort((left, right) =>
      sort === 'deadline'
        ? compareDeadlines(left.notice, right.notice)
        : (Date.parse(left.change.detectedAt) - Date.parse(right.change.detectedAt)) *
          (sort === 'oldest' ? 1 : -1),
    )
  const priorities = { MISSING: 0, NEEDS_UPDATE: 1, CHECK: 2, MET: 3 }
  const visibleTasks = tasks
    .filter(
      ({ notice, item }) =>
        (filter === 'all' || item.status === filter) &&
        matches(query, [
          notice.title,
          notice.agency,
          notice.number,
          item.title,
          item.reason,
          item.nextAction,
          itemLabels[item.status],
        ]),
    )
    .sort((left, right) =>
      sort === 'name'
        ? left.item.title.localeCompare(right.item.title, 'ko')
        : sort === 'priority'
          ? priorities[left.item.status] - priorities[right.item.status] || compareDeadlines(left, right)
          : compareDeadlines(left, right) ||
            priorities[left.item.status] - priorities[right.item.status],
    )
  const visibleDocuments = documents
    .filter(
      ({ notice, document, replaced }) =>
        (filter === 'all' || (filter === 'previous' ? replaced : !replaced)) &&
        matches(query, [document.name, notice.title, notice.agency, notice.number]),
    )
    .sort((left, right) =>
      sort === 'name'
        ? left.document.name.localeCompare(right.document.name, 'ko')
        : (Date.parse(left.document.uploadedAt) - Date.parse(right.document.uploadedAt)) *
          (sort === 'oldest' ? 1 : -1),
    )
  const totals = {
    notices: notices.length,
    changes: changes.length,
    tasks: tasks.length,
    documents: documents.length,
  }
  const counts = {
    notices: visibleNotices.length,
    changes: visibleChanges.length,
    tasks: visibleTasks.length,
    documents: visibleDocuments.length,
  }
  const count = counts[page]
  const total = totals[page]
  const comparison = page === 'changes' ? comparisonNote(notices) : ''
  const hasPending = notices.some((notice) => notice.status === 'ACTIVE' && notice.phase !== 'READY')

  return (
    <div className={styles.page}>
      <div className={styles.summaries} aria-label="전체 목록 요약">
        {page === 'notices' && (
          <>
            <Summary
              icon={FolderOpen}
              label="진행 중인 공고"
              value={countNotices((notice) => notice.status === 'ACTIVE')}
              detail={`전체 ${notices.length}개 공고 추적 중`}
            />
            <Summary
              icon={ListChecks}
              label="남은 할 일"
              value={tasks.length}
              detail="진행 공고의 확인·보완 항목"
              tone="orange"
            />
            <Summary
              icon={Clock3}
              label="마감 임박"
              value={urgentCount}
              detail="오늘부터 3일 이내 마감"
              tone="blue"
            />
          </>
        )}
        {page === 'changes' && (
          <>
            <Summary
              icon={History}
              label="확인된 변경"
              value={changes.length}
              detail="추적 공고의 전체 변경 내역"
            />
            <Summary
              icon={BellRing}
              label="요건 변경"
              value={changes.filter((row) => row.change.category === '요건 변경').length}
              detail="변경 후 체크리스트 확인"
              tone="orange"
            />
            <Summary
              icon={Clock3}
              label="마감 변경"
              value={changes.filter((row) => row.change.category === '마감 변경').length}
              detail="변경된 제출 기한 확인"
              tone="blue"
            />
          </>
        )}
        {page === 'tasks' && (
          <>
            <Summary
              icon={ClipboardList}
              label="남은 할 일"
              value={tasks.length}
              detail={`${new Set(tasks.map((row) => row.notice.id)).size}개 진행 공고에서 확인 필요`}
            />
            <Summary
              icon={TriangleAlert}
              label="보완·증빙 확인"
              value={tasks.filter((row) => row.item.status !== 'CHECK').length}
              detail="공고 근거와 내 서류 대조"
              tone="orange"
            />
            <Summary
              icon={Clock3}
              label="마감 임박 할 일"
              value={
                tasks.filter(({ deadline, notice }) =>
                  isUrgent({ deadline, status: notice.status }, now),
                ).length
              }
              detail="오늘부터 3일 이내 마감"
              tone="blue"
            />
          </>
        )}
        {page === 'documents' && (
          <>
            <Summary
              icon={FileText}
              label="현재 파일"
              value={documents.filter((row) => !row.replaced).length}
              detail="교체되지 않은 검토 서류"
            />
            <Summary
              icon={FileClock}
              label="이전 파일"
              value={documents.filter((row) => row.replaced).length}
              detail="새 파일로 교체한 서류 이력"
              tone="orange"
            />
            <Summary
              icon={FolderOpen}
              label="서류가 있는 공고"
              value={countNotices((notice) => notice.documents.length > 0)}
              detail={`전체 ${notices.length}개 추적 공고 기준`}
              tone="blue"
            />
          </>
        )}
      </div>

      {page === 'notices' && (route.filter === 'import' || importFeedback) && (
        <ImportGuide
          notices={notices} go={go} route={route} live={live} lookupImport={lookupImport}
          feedback={importFeedback} onClose={closeImportGuide}
        />
      )}

      <section className={styles.listCard} aria-label={config.title}>
        <ListHeading
          title={config.title}
          detail={config.detail}
          action={
            page === 'notices' ? (
              <button
                type="button"
                className={styles.primaryButton}
                onClick={openImport}
                disabled={openingImport}
              >
                <Puzzle size={16} aria-hidden="true" />
                {openingImport ? '확장 여는 중…' : '확장으로 가져오기'}
              </button>
            ) : (
              <span className={styles.contextLabel}>
                <Blocks size={14} aria-hidden="true" />
                모든 추적 공고
              </span>
            )
          }
        />
        <ListToolbar
          filters={filters}
          filter={filter}
          onFilter={setFilter}
          query={query}
          onQuery={setQuery}
          placeholder={config.placeholder}
          sort={sort}
          onSort={setSort}
          sorts={config.sorts}
        />
        <ResultCount count={count} total={total} query={query} filtered={filtered} onReset={reset} />
        {comparison && count > 0 && <p className={styles.listFooter}>{comparison}</p>}
        {count === 0 ? (
          <EmptyState
            title={
              filtered
                ? '조건에 맞는 항목이 없어요'
                : page === 'notices'
                  ? '아직 추적 중인 공고가 없어요'
                  : page === 'changes'
                    ? '아직 확인된 변경이 없어요'
                    : page === 'tasks'
                      ? '현재 확인할 요건이 없어요'
                      : '아직 추가한 서류가 없어요'
            }
            description={
              filtered
                ? '검색어를 바꾸거나 필터를 초기화해 보세요.'
                : page === 'notices'
                  ? '나라장터에서 BidPatch 확장으로 공고를 가져오면 이곳에 표시됩니다.'
                  : page === 'changes'
                    ? comparison || '확인된 변경이 생기면 이전·이후 내용과 함께 이곳에 표시됩니다.'
                    : page === 'tasks'
                      ? hasPending
                        ? '검토가 끝난 요건만 집계합니다. 내 공고에서 서류를 추가하거나 검토 상태를 확인하세요.'
                        : '진행 공고의 준비된 체크리스트에 남은 확인·보완 항목이 없습니다.'
                      : '공고 상세의 검토 서류 탭에서 파일을 한 건씩 추가하세요.'
            }
            onReset={filtered ? reset : undefined}
            action={
              !filtered ? (
                page === 'notices' ? (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => go({ page: 'notices', filter: 'import' })}
                  >
                    확장 사용 방법 보기
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                ) : page === 'documents' || (page === 'tasks' && hasPending) ? (
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => go({ page: 'notices' })}
                  >
                    내 공고에서 확인
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                ) : undefined
              ) : undefined
            }
          />
        ) : page === 'notices' ? (
          <NoticeRows rows={visibleNotices} go={go} now={now} />
        ) : page === 'changes' ? (
          <ChangeRows rows={visibleChanges} go={go} />
        ) : page === 'tasks' ? (
          <TaskRows rows={visibleTasks} go={go} now={now} />
        ) : (
          <DocumentRows rows={visibleDocuments} go={go} />
        )}
        {count > 0 && (
          <div className={styles.listFooter}>
            <CheckCheck size={14} aria-hidden="true" />
            <span>
              {page === 'notices'
                ? '공식 차수와 마감 시각을 함께 확인하세요. 마감은 한국 시간 기준입니다.'
                : page === 'changes'
                  ? '읽음 여부와 관계없이 확인된 변경을 표시합니다. 비교 근거는 상세에서 확인하세요.'
                  : page === 'tasks'
                    ? '파일에서 미확인은 검토 파일에 근거가 없다는 뜻입니다. 실제 제출 여부는 별도로 확인하세요.'
                    : '서류 추가는 검토용입니다. 실제 입찰 제출과 제출 완료 표시는 별도로 관리하세요.'}
            </span>
          </div>
        )}
      </section>
      {page === 'tasks' && hasPending && count > 0 && (
        <div className={styles.note}>
          <Info size={16} aria-hidden="true" />
          <span>검토 결과가 준비되지 않은 공고는 집계에서 제외됩니다.</span>
          <button type="button" onClick={() => go({ page: 'notices', filter: 'active' })}>
            진행 공고 확인
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {page === 'documents' && (
        <div className={styles.note}>
          <Info size={16} aria-hidden="true" />
          <span>새 서류 추가와 기존 파일 교체는 공고 상세의 ‘검토 서류’에서 진행하세요.</span>
          <button type="button" onClick={() => go({ page: 'notices' })}>
            내 공고 보기
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}

function NoticeRows({ rows, go, now }: { rows: Notice[]; go: ViewProps['go']; now: string }) {
  return (
    <div className={styles.tableWrap}>
      <table className={`${styles.table} ${styles.noticeTable}`}>
        <caption className={styles.srOnly}>추적 중인 공고와 체크리스트 진행 상태</caption>
        <thead>
          <tr>
            <th scope="col">공고 정보</th>
            <th scope="col">상태</th>
            <th scope="col">체크리스트</th>
            <th scope="col">마감일 · 한국 시간</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((notice) => {
            const state = noticeState(notice)
            const previousCollection = notice.versionId && notice.collectionStatus && notice.collectionStatus !== 'READY'
            const met = notice.items.filter((item) => item.status === 'MET').length
            const remaining = notice.items.length - met
            return (
              <tr key={notice.id}>
                <td className={styles.primaryCell}>
                  <div className={styles.noticeTopline}>
                    <span>{notice.agency}</span>
                    {notice.revision && (
                      <span>{previousCollection ? '마지막 수집 차수' : '공식 차수'} {notice.revision}</span>
                    )}
                  </div>
                  <DetailButton onClick={() => go({ page: 'detail', id: notice.id, tab: 'checklist' })}>
                    {notice.title}
                  </DetailButton>
                  {notice.number !== notice.title && <span className={styles.meta}>{notice.number}</span>}
                </td>
                <td data-label="상태">
                  <Badge tone={state.tone}>{state.text}</Badge>
                  <p className={styles.cellHint}>{phaseText(notice)}</p>
                </td>
                <td data-label="체크리스트">
                  {notice.phase === 'READY' && notice.items.length > 0 ? (
                    <div className={styles.progressCell}>
                      <div>
                        <span>
                          충족 <strong>{met}</strong> / {notice.items.length}
                        </span>
                        <span className={remaining ? styles.remaining : styles.completed}>
                          {remaining ? `${remaining}건 확인` : '모두 충족'}
                        </span>
                      </div>
                      <div
                        className={styles.progressTrack}
                        role="meter"
                        aria-label={`${notice.title} 요건 충족`}
                        aria-valuemin={0}
                        aria-valuemax={notice.items.length}
                        aria-valuenow={met}
                      >
                        <span style={{ width: `${(met / notice.items.length) * 100}%` }} />
                      </div>
                    </div>
                  ) : (
                    <span className={styles.muted}>
                      {notice.phase === 'READY'
                        ? '검토할 요건 없음'
                        : notice.phase === 'NO_UPLOADS'
                          ? '서류 추가 필요'
                          : notice.phase === 'FAILED'
                            ? notice.collectionStatus === 'FAILED'
                              ? '원본 수집 확인 필요'
                              : '분석 결과 확인 필요'
                            : '결과 준비 중'}
                    </span>
                  )}
                </td>
                <td data-label="마감일">
                  <Deadline notice={notice} now={now} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function ChangeRows({ rows, go }: { rows: ChangeRow[]; go: ViewProps['go'] }) {
  return (
    <div className={styles.changeList}>
      {rows.map(({ notice, change }) => (
        <article className={styles.changeRow} key={`${notice.id}:${change.id}`}>
          <div className={styles.changeHeader}>
            <div className={styles.changeTitle}>
              <Badge
                tone={
                  change.category === '요건 변경'
                    ? 'purple'
                    : change.category === '마감 변경'
                      ? 'orange'
                      : 'blue'
                }
              >
                {change.category}
              </Badge>
              <DetailButton
                onClick={() => go({ page: 'detail', id: notice.id, tab: 'changes', itemId: change.id })}
              >
                {change.summary}
              </DetailButton>
            </div>
            <span className={styles.timestamp}>
              <Clock3 size={13} aria-hidden="true" />
              {dateText(change.detectedAt)} 확인
            </span>
          </div>
          <button
            type="button"
            className={styles.noticeReference}
            onClick={() => go({ page: 'detail', id: notice.id, tab: 'changes', itemId: change.id })}
          >
            <FolderOpen size={14} aria-hidden="true" />
            <span>{notice.title}</span>
            <span className={styles.referenceAgency}>{notice.agency}</span>
          </button>
          <div className={styles.comparison}>
            <div className={styles.before}>
              <span className={styles.compareLabel}>변경 전</span>
              <p>{change.before.excerpt || '근거 발췌 미확인'}</p>
              <span className={styles.evidenceLocation}>
                {change.before.file} · {change.before.location}
              </span>
            </div>
            <span className={styles.compareArrow}>
              <ArrowRight size={16} aria-hidden="true" />
            </span>
            <div className={styles.after}>
              <span className={styles.compareLabel}>변경 후</span>
              <p>{change.after.excerpt || '근거 발췌 미확인'}</p>
              <span className={styles.evidenceLocation}>
                {change.after.file} · {change.after.location}
              </span>
            </div>
          </div>
          <div className={styles.changeFooter}>
            <span>
              {change.itemId ? (
                <>
                  <ListChecks size={13} aria-hidden="true" />
                  관련 체크리스트 요건 있음
                </>
              ) : (
                <>
                  <Info size={13} aria-hidden="true" />
                  일반 공고 정보 변경
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => go({ page: 'detail', id: notice.id, tab: 'changes', itemId: change.id })}
            >
              근거 비교하기
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </article>
      ))}
    </div>
  )
}

function TaskRows({ rows, go, now }: { rows: TaskRow[]; go: ViewProps['go']; now: string }) {
  return (
    <div className={styles.taskList}>
      {rows.map(({ notice, item, deadline }) => (
        <article className={styles.taskRow} key={`${notice.id}:${item.id}`}>
          <span className={`${styles.taskIcon} ${styles[itemTones[item.status]]}`}>
            <ListChecks size={20} aria-hidden="true" />
          </span>
          <div className={styles.taskBody}>
            <Badge tone={itemTones[item.status]}>{itemLabels[item.status]}</Badge>
            <DetailButton
              onClick={() => go({ page: 'detail', id: notice.id, tab: 'checklist', itemId: item.id })}
            >
              {item.title}
            </DetailButton>
            <p className={styles.taskReason}>{item.reason}</p>
            <div className={styles.nextAction}>
              <span>다음 행동</span>
              <p>{item.nextAction}</p>
            </div>
            <button
              type="button"
              className={styles.noticeReference}
              onClick={() => go({ page: 'detail', id: notice.id, tab: 'checklist', itemId: item.id })}
            >
              <FolderOpen size={13} aria-hidden="true" />
              <span>{notice.title}</span>
            </button>
          </div>
          <div className={styles.taskSide}>
            <Deadline notice={{ deadline, status: notice.status }} now={now} />
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => go({ page: 'detail', id: notice.id, tab: 'checklist', itemId: item.id })}
            >
              요건 확인
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </article>
      ))}
    </div>
  )
}

function DocumentRows({ rows, go }: { rows: DocumentRow[]; go: ViewProps['go'] }) {
  return (
    <div className={styles.tableWrap}>
      <table className={`${styles.table} ${styles.documentTable}`}>
        <caption className={styles.srOnly}>공고별 현재 검토 서류와 교체 이전 파일</caption>
        <thead>
          <tr>
            <th scope="col">파일 정보</th>
            <th scope="col">관련 공고</th>
            <th scope="col">추가 시각 · 한국 시간</th>
            <th scope="col">파일 이력</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ notice, document, replaced }) => {
            const evidenceCount =
              notice.phase === 'READY'
                ? notice.items.filter((item) => {
                    const evidence =
                      item.documentEvidenceList ?? (item.documentEvidence ? [item.documentEvidence] : [])
                    return evidence.some((entry) =>
                      entry.documentId
                        ? entry.documentId === document.id
                        : !replaced && entry.file === document.name,
                    )
                  }).length
                : 0
            return (
              <tr key={`${notice.id}:${document.id}`}>
                <td className={styles.primaryCell}>
                  <div className={styles.fileCell}>
                    <span className={`${styles.fileIcon} ${replaced ? styles.oldFile : ''}`}>
                      <FileText size={22} aria-hidden="true" />
                      <small>{extensionOf(document.name)}</small>
                    </span>
                    <div className={styles.fileCopy}>
                      <DetailButton
                        onClick={() =>
                          go({ page: 'detail', id: notice.id, tab: 'documents', itemId: document.id })
                        }
                      >
                        {document.name}
                      </DetailButton>
                      <span className={styles.meta}>
                        {fileSize(document.size)}
                        {evidenceCount > 0 && ` · ${evidenceCount}개 요건의 근거에 연결`}
                      </span>
                    </div>
                  </div>
                </td>
                <td data-label="관련 공고">
                  <button
                    type="button"
                    className={styles.documentNotice}
                    onClick={() =>
                      go({ page: 'detail', id: notice.id, tab: 'documents', itemId: document.id })
                    }
                  >
                    {notice.title}
                  </button>
                  <p className={styles.cellHint}>{notice.agency}</p>
                </td>
                <td data-label="추가 시각">
                  <span className={styles.date}>{dateText(document.uploadedAt)}</span>
                </td>
                <td data-label="파일 이력">
                  <Badge tone={replaced ? 'muted' : 'purple'}>
                    {replaced ? '이전 파일' : '현재 파일'}
                  </Badge>
                  <p className={styles.cellHint}>
                    {replaced
                      ? '새 파일로 교체됨'
                      : document.replacesDocumentId
                        ? '기존 파일을 보완함'
                        : '추가한 검토 서류'}
                  </p>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function ImportGuide({ feedback, onClose, ...props }: Omit<ViewProps, 'now'> & {
  feedback: Exclude<ImportLaunchResult, 'opened'> | null
  onClose: () => void
}) {
  const demo = importMode === 'demo'
  const installation = demo ? '시연용 BidPatch 확장(chrome-extension/dist-demo)' : 'BidPatch 확장'
  return (
    <section className={styles.importGuide} aria-labelledby="bidpatch-import-title">
      <div className={styles.importHeading}>
        <span className={styles.importIcon}>
          <Puzzle size={22} aria-hidden="true" />
        </span>
        <div>
          <h2 id="bidpatch-import-title">확장 프로그램으로 공고 가져오기</h2>
          <p>{demo ? '시연용 확장에서 예제 공고를 선택할 수 있어요.' : '나라장터에서 선택한 공고를 내 추적 목록에 모아보세요.'}</p>
        </div>
        <button
          type="button"
          className={styles.iconButton}
          onClick={onClose}
          aria-label="확장 사용 안내 닫기"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {feedback && (
        <p className={styles.importFeedback} role="status">
          {feedback === 'unavailable'
            ? `${installation}을 설치하거나 다시 불러온 뒤 이 페이지를 새로고침하고 다시 시도하세요.`
            : 'BidPatch 확장을 열지 못했습니다. Chrome의 확장 프로그램 메뉴에서 BidPatch를 실행하세요.'}
        </p>
      )}
      <ol className={styles.importSteps}>
        <li>
          <span className={styles.stepNumber}>01</span>
          <MonitorUp size={20} aria-hidden="true" />
          <h3>{demo ? '시연용 확장 설치' : '나라장터 열기'}</h3>
          {demo ? <p>Chrome의 확장 프로그램 관리에서 chrome-extension/dist-demo 폴더를 불러오세요.</p> : <p>
            나라장터에 로그인한 뒤<br />
            나의투찰내역으로 이동하세요.
          </p>}
        </li>
        <li>
          <span className={styles.stepNumber}>02</span>
          <Puzzle size={20} aria-hidden="true" />
          <h3>{demo ? '이 페이지에서 확장 열기' : 'BidPatch 확장 실행'}</h3>
          {demo ? <p>페이지를 새로고침한 뒤 확장으로 가져오기를 누르세요.</p> : <p>
            브라우저의 확장 프로그램에서
            <br />
            BidPatch를 실행하세요.
          </p>}
        </li>
        <li>
          <span className={styles.stepNumber}>03</span>
          <ArrowDownToLine size={20} aria-hidden="true" />
          <h3>{demo ? '예제 공고 선택' : '추적할 공고 선택'}</h3>
          <p>
            가져올 공고를 선택한 뒤<br />내 공고에서 수집 상태를 확인하세요.
          </p>
        </li>
      </ol>
      {!props.live && (
        <p className={styles.importNote}>
          <Sparkles size={15} aria-hidden="true" />
          아래는 예시 결과입니다. 데모에서는 나라장터 공고를 수집하지 않습니다.
        </p>
      )}
      <ImportResults key={props.route.importId} {...props} />
    </section>
  )
}
