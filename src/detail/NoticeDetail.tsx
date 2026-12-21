import Attachments from './Attachments'
import RevisionImpact from './RevisionImpact.tsx'
import UploadBudget from './UploadBudget'
import { validatePdf } from './uploadPolicy'
import PdfDialog from './PdfDialog'
import type { PreviewTarget } from '../model'
import { useEffect, useId, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, KeyboardEvent, ReactNode } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Circle,
  CircleAlert,
  Clock3,
  Download,
  FileCheck2,
  FilePlus2,
  FileSearch,
  FileText,
  FolderOpen,
  History,
  Info,
  LoaderCircle,
  Paperclip,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import type { Change, DetailProps, Doc, Evidence, Item, Status, Tab } from '../model'
import { dateText, daysLeft } from '../data'
import { currentDocs } from '../workflow'
import { formatExcerpt } from './excerpt'
import styles from './NoticeDetail.module.css'

const statusInfo: Record<
  Status,
  { label: string; short: string; className: string; icon: typeof Check }
> = {
  MET: { label: '요건 충족', short: '충족', className: styles.met, icon: CheckCircle2 },
  NEEDS_UPDATE: { label: '보완 필요', short: '보완 필요', className: styles.update, icon: CircleAlert },
  MISSING: {
    label: '검토 파일에서 확인되지 않음',
    short: '확인되지 않음',
    className: styles.missing,
    icon: FileSearch,
  },
  CHECK: { label: '직접 확인 필요', short: '확인 필요', className: styles.check, icon: Info },
}

const tabs: { id: Tab; label: string; icon: typeof Check }[] = [
  { id: 'checklist', label: '체크리스트', icon: FileCheck2 },
  { id: 'changes', label: '정정 비교', icon: History },
  { id: 'documents', label: '검토 서류', icon: FolderOpen },
  { id: 'submission', label: '제출 표시', icon: CheckCheck },
]

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function StatusBadge({ status, full = false }: { status: Status; full?: boolean }) {
  const info = statusInfo[status]
  const Icon = info.icon
  return (
    <span className={`${styles.badge} ${info.className}`}>
      <Icon size={14} aria-hidden="true" />
      {full ? info.label : info.short}
    </span>
  )
}

function EmptyState({
  icon: Icon = FileSearch,
  title,
  children,
}: {
  icon?: typeof Check
  title: string
  children: ReactNode
}) {
  return (
    <div className={styles.empty}>
      <span className={styles.emptyIcon}>
        <Icon size={26} aria-hidden="true" />
      </span>
      <h3>{title}</h3>
      <div>{children}</div>
    </div>
  )
}

const stateLabels: Record<string, string> = {
  QUEUED: '대기 중',
  RUNNING: '진행 중',
  READY: '완료',
  FAILED: '실패',
  NO_UPLOADS: '서류 없음',
  WAITING_FOR_CHECKLIST: '체크리스트 대기 중',
  NOT_REQUESTED: '검토 실행 전',
  REVIEWING: '재검토 중',
  COLLECTING: '수집 중',
}

function RequirementDetails({ requirement }: Pick<Item, 'requirement'>) {
  if (!requirement) return null
  const rows = [
    ['적용 대상', requirement.applicability],
    ['판단 기준', requirement.criteria],
    ['필요 서류', requirement.requiredDocuments.join(' · ')],
    ['제출 기한', requirement.dueAt ? dateText(requirement.dueAt) : null],
    ['제출 방법', requirement.submissionMethod],
  ].filter(([, value]) => value)
  if (!rows.length) return null
  return (
    <dl className={styles.requirement}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function EvidenceGroup({
  list,
  evidence,
  versionId,
  missing,
  ...rest
}: {
  list?: Evidence[]
  versionId?: string
  missing?: boolean
  evidence?: Evidence
  kind: 'notice' | 'document' | 'before' | 'after'
  onOpen: (evidence: Evidence) => void
}) {
  const entries = list ?? (evidence ? [evidence] : [])
  if (!entries.length) return <EvidenceCard {...rest} missing={missing} />
  return (
    <div className={styles.evidenceGroup}>
      {entries.map((entry, index) => (
        <EvidenceCard
          key={index}
          {...rest}
          evidence={{ ...entry, noticeVersionId: entry.noticeVersionId ?? versionId }}
        />
      ))}
    </div>
  )
}

function EvidenceCard({
  evidence,
  kind,
  onOpen,
  missing,
}: {
  missing?: boolean
  evidence?: Evidence
  kind: 'notice' | 'document' | 'before' | 'after'
  onOpen: (evidence: Evidence) => void
}) {
  const labels = {
    notice: '공고의 요구사항',
    document: '내 서류에서 확인한 내용',
    before: '변경 전',
    after: '변경 후',
  }
  return (
    <div
      className={`${styles.evidence} ${kind === 'after' ? styles.afterEvidence : ''} ${kind === 'before' ? styles.beforeEvidence : ''}`}
    >
      <div className={styles.evidenceLabel}>
        <span>
          {kind === 'before' ? '−' : kind === 'after' ? '+' : <FileText size={14} aria-hidden="true" />}
          {labels[kind]}
        </span>
        {evidence && <span>{evidence.location}</span>}
      </div>
      {evidence ? (
        <>
          <blockquote>{formatExcerpt(evidence.excerpt)}</blockquote>
          <button className={styles.evidenceFile} onClick={() => onOpen(evidence)}>
            <Paperclip size={13} aria-hidden="true" />
            <span>{evidence.file}</span>
            <ArrowUpRight size={14} aria-hidden="true" />
            <span className={styles.srOnly}>근거 발췌 자세히 보기</span>
          </button>
        </>
      ) : (
        <div className={styles.noEvidence}>
          <FileSearch size={22} aria-hidden="true" />
          {missing ? (
            <>
              <p>검토 파일에서 확인되지 않았어요.</p>
              <span>관련 증빙을 추가하거나 서류 내용을 직접 확인해 주세요.</span>
            </>
          ) : (
            <p>제공된 발췌가 없어요.</p>
          )}
        </div>
      )}
    </div>
  )
}

function EvidenceDialog({
  evidence,
  close,
  notice,
  attachment,
  preview,
  download,
  live,
}: Pick<DetailProps, 'notice' | 'attachment' | 'download' | 'preview' | 'live'> & { evidence: Evidence; close: () => void }) {
  const doc = notice.documents.find((d) => d.id === evidence.documentId)
  const versionId = evidence.noticeVersionId ?? notice.versionId
  const id = evidence.attachmentId
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className={styles.dialogHead}>
        <div>
          <span className={styles.eyebrow}>원문 근거</span>
          <h2 id={titleId}>{evidence.file}</h2>
        </div>
        <button className={styles.iconButton} onClick={close} aria-label="근거 창 닫기">
          <X size={20} />
        </button>
      </div>
      <div className={styles.dialogBody}>
        <span className={styles.badge}>
          <FileText size={14} aria-hidden="true" />
          {evidence.location}
        </span>
        <blockquote>{formatExcerpt(evidence.excerpt)}</blockquote>
        <p className={styles.muted}>최종 판단 전 해당 문서의 전체 내용도 함께 확인해 주세요.</p>
      </div>
      <div className={styles.dialogFooter}>
        {preview && /\.pdf$/i.test(evidence.file.trim()) &&
          ((doc && (live || doc.file)) || (id && attachment && versionId)) && (
            <button
              className={styles.smallButton}
              onClick={() => preview({
                name: evidence.file, doc, attachmentId: id, versionId,
                location: evidence.location, excerpt: evidence.excerpt,
              })}
            >
              <FileSearch size={14} />
              PDF에서 근거 보기
            </button>
          )}
        {doc && download && (
          <button className={styles.smallButton} onClick={() => download(doc)}>
            <Download size={14} />
            검토 서류 다운로드
          </button>
        )}
        {id && attachment && versionId && (
          <button className={styles.smallButton} onClick={() => attachment(id, evidence.file, versionId)}>
            <Download size={14} />
            공고 첨부 다운로드
          </button>
        )}
        <button className={styles.secondaryButton} onClick={close}>
          확인했어요
        </button>
      </div>
    </dialog>
  )
}

function Checklist({
  notice,
  route,
  go,
  openEvidence,
}: Pick<DetailProps, 'notice' | 'route' | 'go'> & { openEvidence: (evidence: Evidence) => void }) {
  const [filter, setFilter] = useState<'all' | Status>('all')
  const firstItem = notice.items.find((item) => item.status !== 'MET') ?? notice.items[0]
  const [expandedId, setExpandedId] = useState<string | undefined>(route.itemId ?? firstItem?.id)
  const selectedRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (route.itemId) selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [route.itemId])
  const visible = notice.items.filter(
    (item) =>
      notice.phase !== 'READY' || filter === 'all' || (!item.unreviewed && item.status === filter),
  )
  const complete = notice.items.filter((item) => item.status === 'MET').length
  const ready = notice.phase === 'READY'
  const checklistReady = notice.checklistStatus === 'READY' || (!notice.checklistStatus && ready)
  const unreviewed = notice.items.filter((item) => item.unreviewed).length
  const filterOptions: { id: 'all' | Status; label: string }[] = [
    { id: 'all', label: '전체' },
    { id: 'NEEDS_UPDATE', label: '보완 필요' },
    { id: 'MISSING', label: '확인되지 않음' },
    { id: 'CHECK', label: '직접 확인' },
    { id: 'MET', label: '충족' },
  ]
  return (
    <div className={styles.contentGrid}>
      <section className={styles.card} aria-labelledby="checklist-heading">
        <div className={styles.cardHeading}>
          <div>
            <h2 id="checklist-heading">
              {ready ? '요건별 검토 결과' : '공고 요건'}{' '}
              <span className={styles.headingCount}>{notice.items.length}</span>
            </h2>
            <p>
              {ready
                ? `공식 차수 ${notice.revision ?? '미확인'} · V${notice.version} 기준으로 서류를 대조했어요.`
                : `V${notice.version} 기준 · 서류 검토와 별도로 공고 요건을 확인할 수 있어요.`}
            </p>
          </div>
          <span className={`${styles.badge} ${ready ? styles.met : styles.check}`}>
            {ready ? (
              <>
                <Check size={13} />
                {unreviewed ? '일부 미검토' : '검토 완료'}
              </>
            ) : notice.phase === 'NOT_REQUESTED' ? (
              '검토 실행 전'
            ) : (
              '검토 결과 없음'
            )}
          </span>
        </div>
        {notice.items.length > 0 ? (
          <>
            {ready && (
              <div className={styles.filters} aria-label="검토 상태 필터">
                {filterOptions.map((option) => (
                  <button
                    key={option.id}
                    className={`${styles.filter} ${filter === option.id ? styles.activeFilter : ''}`}
                    aria-pressed={filter === option.id}
                    onClick={() => setFilter(option.id)}
                  >
                    {option.label}
                    <span>
                      {option.id === 'all'
                        ? notice.items.length
                        : notice.items.filter((item) => !item.unreviewed && item.status === option.id)
                            .length}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className={styles.checklist}>
              {visible.length ? (
                visible.map((item, index) => {
                  const expanded = expandedId === item.id
                  const reviewed = ready && !item.unreviewed
                  const related = notice.changes.filter(
                    (change) =>
                      (!change.toVersionId || change.toVersionId === notice.versionId) &&
                      (change.afterIds?.includes(item.id) || change.itemId === item.id),
                  )
                  return (
                    <article
                      key={item.id}
                      className={`${styles.item} ${expanded ? styles.expandedItem : ''}`}
                    >
                      <button
                        ref={route.itemId === item.id ? selectedRef : undefined}
                        className={styles.itemTrigger}
                        id={`item-${item.id}`}
                        aria-expanded={expanded}
                        aria-controls={expanded ? `evidence-${item.id}` : undefined}
                        onClick={() => {
                          if (expanded) setExpandedId(undefined)
                          else {
                            setExpandedId(item.id)
                            if (route.itemId !== item.id)
                              go({ page: 'detail', id: notice.id, tab: 'checklist', itemId: item.id })
                          }
                        }}
                      >
                        <span
                          className={`${styles.itemMarker} ${reviewed ? statusInfo[item.status].className : styles.neutral}`}
                        >
                          {reviewed && item.status === 'MET' ? (
                            <Check size={16} aria-hidden="true" />
                          ) : (
                            <span>
                              {String(notice.items.indexOf(item) + 1 || index + 1).padStart(2, '0')}
                            </span>
                          )}
                        </span>
                        <span className={styles.itemTitle}>
                          <strong>{item.title}</strong>
                          {reviewed && <span>{item.reason}</span>}
                        </span>
                        <span className={styles.itemBadge}>
                          {reviewed ? (
                            <StatusBadge status={item.status} />
                          ) : (
                            <span className={styles.badge}>미검토</span>
                          )}
                        </span>
                        <ChevronDown
                          size={17}
                          className={expanded ? styles.chevronOpen : styles.chevron}
                          aria-hidden="true"
                        />
                      </button>
                      {expanded && (
                        <div className={styles.itemDetail} id={`evidence-${item.id}`}>
                          {reviewed && (
                            <div className={styles.mobileStatus}>
                              <StatusBadge status={item.status} full />
                            </div>
                          )}
                          <RequirementDetails requirement={item.requirement} />
                          <div className={reviewed ? styles.evidencePair : undefined}>
                            <EvidenceGroup
                              list={item.noticeEvidenceList}
                              evidence={item.noticeEvidence}
                              kind="notice"
                              onOpen={openEvidence}
                            />
                            {reviewed && (
                              <EvidenceGroup
                                list={item.documentEvidenceList}
                                evidence={item.documentEvidence}
                                kind="document"
                                missing={item.status === 'MISSING'}
                                onOpen={openEvidence}
                              />
                            )}
                          </div>
                          {reviewed && (
                            <div className={styles.nextAction}>
                              <span className={styles.nextActionIcon}>
                                {item.status === 'MET' ? (
                                  <ShieldCheck size={19} />
                                ) : (
                                  <ArrowUpRight size={19} />
                                )}
                              </span>
                              <div>
                                <span>{item.status === 'MET' ? '확인한 내용' : '다음으로 할 일'}</span>
                                <p>{item.nextAction}</p>
                              </div>
                              {!notice.historical && item.status !== 'MET' && (
                                <button
                                  className={styles.primaryButton}
                                  onClick={() =>
                                    go({
                                      page: 'detail',
                                      id: notice.id,
                                      tab: 'documents',
                                      itemId: item.id,
                                    })
                                  }
                                >
                                  <FilePlus2 size={15} aria-hidden="true" />
                                  서류 보완
                                  <ArrowRight size={14} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          )}
                          {related.map((change) => (
                            <button
                              key={change.id}
                              className={styles.relatedChange}
                              onClick={() =>
                                go({
                                  page: 'detail',
                                  id: notice.id,
                                  tab: 'changes',
                                  itemId: change.id,
                                })
                              }
                            >
                              <History size={14} aria-hidden="true" />이 요건의 정정 전후 비교
                              {related.length > 1 && ` · ${change.summary}`}
                              <ArrowRight size={14} aria-hidden="true" />
                            </button>
                          ))}
                        </div>
                      )}
                    </article>
                  )
                })
              ) : (
                <EmptyState title="이 상태에 해당하는 항목이 없어요">
                  <p>다른 상태를 선택하면 검토 결과를 볼 수 있어요.</p>
                  <button className={styles.textButton} onClick={() => setFilter('all')}>
                    전체 항목 보기 <ArrowRight size={14} />
                  </button>
                </EmptyState>
              )}
            </div>
          </>
        ) : (
          <EmptyState
            title={
              checklistReady
                ? '등록된 공고 요건이 없어요'
                : notice.checklistStatus === 'FAILED' || notice.phase === 'FAILED'
                  ? '공고 요건을 확인하지 못했어요'
                  : '체크리스트를 준비하고 있어요'
            }
          >
            <p>공고 원문과 첨부 문서에서 제출 요건을 확인해 주세요.</p>
          </EmptyState>
        )}
      </section>
      <aside className={styles.aside}>
        <section className={`${styles.card} ${styles.summaryCard}`}>
          <div className={styles.asideHeading}>
            <span className={styles.purpleIcon}>
              <ShieldCheck size={19} />
            </span>
            <h2>서류 준비 현황</h2>
          </div>
          {ready ? (
            <>
              <div className={styles.progressSummary}>
                <strong>
                  {complete}
                  <span> / {notice.items.length}</span>
                </strong>
                <span>요건 충족</span>
              </div>
              <div
                className={styles.progressTrack}
                role="progressbar"
                aria-label="요건 충족 현황"
                aria-valuenow={complete}
                aria-valuemin={0}
                aria-valuemax={notice.items.length || 1}
              >
                <span
                  style={{
                    width: `${notice.items.length ? (complete / notice.items.length) * 100 : 0}%`,
                  }}
                />
              </div>
              <div className={styles.statusBreakdown}>
                {unreviewed > 0 && (
                  <div>
                    미검토<strong>{unreviewed}</strong>
                  </div>
                )}
                {(['NEEDS_UPDATE', 'MISSING', 'CHECK'] as Status[]).map((status) => (
                  <div key={status}>
                    <span className={`${styles.dot} ${statusInfo[status].className}`} />
                    {statusInfo[status].short}
                    <strong>
                      {notice.items.filter((item) => !item.unreviewed && item.status === status).length}
                    </strong>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className={styles.smallNote}>
              {notice.phase === 'NOT_REQUESTED'
                ? '업로드한 서류로 검토를 실행하면 요건별 충족 현황이 표시됩니다.'
                : '서류 검토가 완료되면 요건별 충족 현황이 표시됩니다.'}
            </p>
          )}
          <button
            className={styles.fullButton}
            onClick={() => go({ page: 'detail', id: notice.id, tab: 'documents' })}
          >
            <UploadCloud size={16} aria-hidden="true" />
            검토 서류 관리
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </section>
        <section className={styles.helpCard}>
          <Info size={18} aria-hidden="true" />
          <div>
            <h3>근거를 함께 확인하세요</h3>
            <p>
              결과를 열면 공고의 요구사항과 내 서류의 발췌를 나란히 볼 수 있어요. 서류 검토와 실제 입찰
              제출은 별개입니다.
            </p>
          </div>
        </section>
      </aside>
    </div>
  )
}

function ChangeLinks({ change, notice, go }: Pick<DetailProps, 'notice' | 'go'> & { change: Change }) {
  const after = change.afterIds ?? (change.itemId ? [change.itemId] : [])
  const before = change.beforeIds ?? []
  const differentVersion = change.toVersionId && change.toVersionId !== notice.versionId
  const versionLabel = (id?: string) => notice.versions?.find((v) => v.id === id)?.versionNumber
  const from = versionLabel(change.fromVersionId)
  const to = versionLabel(change.toVersionId)
  return (
    <div className={styles.linkGroup}>
      {before.length + after.length > 0 && change.beforeIds && (
        <p className={styles.changeFootnote}>
          변경 전 요건 {before.length}개 → 변경 후 {after.length}개
        </p>
      )}
      {before.map(
        (itemId, index) =>
          change.fromVersionId && (
            <button
              key={'before' + itemId}
              className={styles.relatedChange}
              onClick={() =>
                go({
                  page: 'detail',
                  id: notice.id,
                  tab: 'checklist',
                  itemId,
                  versionId: change.fromVersionId,
                })
              }
            >
              {from && 'V' + from + ' · '}변경 전 요건 {index + 1}
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          ),
      )}
      {after.map((itemId, index) => {
        const title = !differentVersion && notice.items.find((item) => item.id === itemId)?.title
        return (
          <button
            key={itemId}
            className={styles.relatedChange}
            onClick={() =>
              go({
                page: 'detail',
                id: notice.id,
                tab: 'checklist',
                itemId,
                ...(differentVersion ? { versionId: change.toVersionId } : {}),
              })
            }
          >
            <FileCheck2 size={14} aria-hidden="true" />
            {change.afterIds
              ? (to ? 'V' + to + ' · ' : '') + '변경 후 요건 ' + (title || index + 1)
              : '연결된 요건 확인'}
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        )
      })}
      {!after.length && (
        <p className={styles.changeFootnote}>
          <Info size={14} aria-hidden="true" />
          {before.length ? '변경 후 연결된 요건 없음' : '공고 정보 변경 · 연결된 검토 항목 없음'}
        </p>
      )}
    </div>
  )
}
function Changes({
  notice,
  loadPrevious,
  route,
  go,
  openEvidence,
}: Pick<DetailProps, 'notice' | 'route' | 'go' | 'loadPrevious'> & { openEvidence: (evidence: Evidence) => void }) {
  const [filter, setFilter] = useState<'all' | Change['category']>('all')
  const categories: Change['category'][] = ['요건 변경', '마감 변경', '첨부 변경']
  for (const extra of ['자격 변경', '재제출 안내', '일반 변경'] as const) {
    if (notice.changes.some((change) => change.category === extra)) categories.push(extra)
  }
  const compared = notice.comparisonStatus
    ? notice.comparisonStatus === 'READY'
    : notice.versionId
      ? notice.version === 1
      : notice.phase === 'READY'
  const changes = [...notice.changes].sort((a, b) => b.detectedAt.localeCompare(a.detectedAt))
  const selectedRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (route.itemId) selectedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [route.itemId])
  const shown = changes.filter((change) => filter === 'all' || change.category === filter)
  return (
    <div className={styles.contentGrid}>
      <section className={styles.card} aria-labelledby="changes-heading">
        <div className={styles.cardHeading}>
          <div>
            <h2 id="changes-heading">
              바뀐 내용, 한눈에 비교 <span className={styles.headingCount}>{changes.length}</span>
            </h2>
            <p>
              {notice.comparisonStatus && `비교 ${stateLabels[notice.comparisonStatus]} · `}공고문에 적힌
              변경 전·후 내용과 연결된 요건을 확인하세요.
            </p>
          </div>
          <History size={20} className={styles.mutedIcon} />
        </div>
        <RevisionImpact notice={notice} go={go} loadPrevious={loadPrevious} />
        {changes.length > 0 ? (
          <>
            {!changes.some((c) => c.toVersionId && c.toVersionId !== notice.versionId) && (
              <div className={styles.versionBand}>
                <span>
                  <span className={styles.muted}>이전 공식 차수</span>
                  <strong>{notice.previousRevision ?? '미확인'}</strong>
                </span>
                <ArrowRight size={17} aria-hidden="true" />
                <span>
                  <span className={styles.muted}>현재 공식 차수</span>
                  <strong className={styles.purpleText}>{notice.revision ?? '미확인'}</strong>
                </span>
                <span className={styles.versionTag}>내부 버전 V{notice.version}</span>
              </div>
            )}
            <div className={styles.filters} aria-label="변경 유형 필터">
              {(['all', ...categories] as const).map((value) => (
                <button
                  key={value}
                  className={`${styles.filter} ${filter === value ? styles.activeFilter : ''}`}
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {value === 'all' ? '전체 변경' : value}
                  <span>
                    {value === 'all'
                      ? changes.length
                      : changes.filter((change) => change.category === value).length}
                  </span>
                </button>
              ))}
            </div>
            <div className={styles.changeList}>
              {shown.length ? (
                shown.map((change) => (
                  <article
                    key={change.id}
                    ref={route.itemId === change.id ? selectedRef : undefined}
                    className={`${styles.changeItem} ${route.itemId === change.id ? styles.selectedChange : ''}`}
                  >
                    <div className={styles.changeHeader}>
                      <span
                        className={`${styles.badge} ${change.category === '마감 변경' ? styles.check : styles.update}`}
                      >
                        {change.category === '마감 변경' ? <Clock3 size={13} /> : <RefreshCw size={13} />}
                        {change.category}
                      </span>
                      <time dateTime={change.detectedAt}>{dateText(change.detectedAt)} 발견</time>
                    </div>
                    <h3>{change.summary}</h3>
                    <div className={styles.evidencePair}>
                      <EvidenceGroup
                        list={change.beforeList}
                        evidence={change.before}
                        versionId={change.fromVersionId}
                        kind="before"
                        onOpen={openEvidence}
                      />
                      <EvidenceGroup
                        list={change.afterList}
                        evidence={change.after}
                        versionId={change.toVersionId}
                        kind="after"
                        onOpen={openEvidence}
                      />
                    </div>
                    <ChangeLinks change={change} notice={notice} go={go} />
                  </article>
                ))
              ) : (
                <EmptyState icon={History} title="이 유형의 변경은 없어요">
                  <p>전체 변경에서 다른 정정 내용을 확인해 보세요.</p>
                  <button className={styles.textButton} onClick={() => setFilter('all')}>
                    전체 변경 보기 <ArrowRight size={14} />
                  </button>
                </EmptyState>
              )}
            </div>
          </>
        ) : (
          <EmptyState
            icon={History}
            title={
              notice.comparisonStatus === 'FAILED'
                ? '정정 비교에 실패했어요'
                : compared
                  ? '비교할 정정 내역이 없어요'
                  : '정정 비교 결과를 준비 중이에요'
            }
          >
            <p>
              {compared
                ? '새 정정이 확인되면 변경 전·후 내용이 이곳에 표시됩니다.'
                : '분석이 끝나기 전에는 변경 여부를 확정할 수 없어요.'}
            </p>
          </EmptyState>
        )}
      </section>
      <aside className={styles.aside}>
        <section className={`${styles.card} ${styles.summaryCard}`}>
          <div className={styles.asideHeading}>
            <span className={styles.purpleIcon}>
              <History size={19} />
            </span>
            <h2>정정 요약</h2>
          </div>
          <div className={styles.changeCounts}>
            {categories.map((category) => (
              <div key={category}>
                <span>{category}</span>
                <strong>
                  {changes.filter((change) => change.category === category).length}
                  <small>건</small>
                </strong>
              </div>
            ))}
          </div>
          <p className={styles.smallNote}>
            정정으로 달라진 요건은 현재 버전의 체크리스트에서 다시 확인하세요.
          </p>
          <button
            className={styles.fullButton}
            onClick={() => go({ page: 'detail', id: notice.id, tab: 'checklist' })}
          >
            체크리스트 확인
            <ArrowRight size={15} />
          </button>
        </section>
        <section className={styles.helpCard}>
          <Info size={18} />
          <div>
            <h3>공식 차수와 내부 버전</h3>
            <p>
              공식 차수는 발주기관의 공고 기준이고, V{notice.version}은 BidPatch에 저장된 검토 버전입니다.
            </p>
          </div>
        </section>
      </aside>
    </div>
  )
}

function DownloadFile({ doc, download, preview, live }: Pick<DetailProps, 'download' | 'preview' | 'live'> & { doc: Doc }) {
  if (!download || (!live && !doc.file)) return null
  return (
    <>
      {preview && /\.pdf$/i.test(doc.name.trim()) && (
        <button
          className={styles.smallButton}
          aria-label={doc.name + ' 미리보기'}
          onClick={() => preview({ name: doc.name, doc })}
        >
          <FileSearch size={14} />
          미리보기
        </button>
      )}
      <button
        className={styles.smallButton}
        aria-label={doc.name + ' 다운로드'}
        onClick={() => download(doc)}
      >
        <Download size={14} />
        다운로드
      </button>
    </>
  )
}
function DocumentRow({
  doc,
  preview,
  download,
  live,
  busy,
  notice,
  remove,
  replace,
  go,
  openEvidence,
}: {
  preview?: DetailProps['preview']
  download?: DetailProps['download']
  live?: boolean
  busy?: boolean
  doc: Doc
  notice: DetailProps['notice']
  remove: DetailProps['remove']
  replace: (doc: Doc) => void
  go: DetailProps['go']
  openEvidence: (evidence: Evidence) => void
}) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const linkedItems =
    notice.phase === 'READY'
      ? notice.items.flatMap((item) =>
          (item.documentEvidenceList ?? (item.documentEvidence ? [item.documentEvidence] : []))
            .filter((e) => (e.documentId ? e.documentId === doc.id : !live && e.file === doc.name))
            .map((evidence) => ({ id: item.id, evidence })),
        )
      : []
  return (
    <article className={styles.documentRow}>
      <span className={styles.fileIcon}>
        <FileText size={22} aria-hidden="true" />
        <span>{doc.name.split('.').pop()?.toUpperCase().slice(0, 5) ?? 'FILE'}</span>
      </span>
      <div className={styles.documentInfo}>
        <h3>{doc.name}</h3>
        <p>
          {fileSize(doc.size)}
          <span>·</span>
          <time dateTime={doc.uploadedAt}>{dateText(doc.uploadedAt)} 추가</time>
        </p>
        <div className={styles.documentLabels}>
          {doc.replacesDocumentId && (
            <span className={styles.replacedLabel}>
              <RefreshCw size={12} />
              기존 파일 교체본
            </span>
          )}
          {linkedItems.length ? (
            linkedItems.map(({ evidence }, index) => (
              <button key={index} className={styles.documentLink} onClick={() => openEvidence(evidence)}>
                <FileSearch size={13} />
                검토 근거 {index + 1} · {evidence.location}
              </button>
            ))
          ) : (
            <span>{notice.phase === 'READY' ? '연결된 검토 근거 없음' : stateLabels[notice.phase]}</span>
          )}
        </div>
      </div>
      <div className={styles.documentActions}>
        <DownloadFile preview={preview} doc={doc} live={live} download={download} />
        {!notice.historical &&
          (confirmDelete ? (
            <div className={styles.deleteConfirm}>
              <span>
                {doc.replacesDocumentId
                  ? '교체본을 삭제할까요? 이전 파일은 자동으로 복구되지 않습니다.'
                  : '이 파일을 삭제할까요?'}
              </span>
              <button className={styles.dangerButton} disabled={busy} onClick={() => remove(doc.id)}>
                삭제 확인
              </button>
              <button className={styles.quietButton} onClick={() => setConfirmDelete(false)}>
                취소
              </button>
            </div>
          ) : (
            <>
              <button className={styles.smallButton} disabled={busy} onClick={() => replace(doc)}>
                <RefreshCw size={13} aria-hidden="true" />
                교체
              </button>
              <button
                className={styles.iconButton}
                aria-label={`${doc.name} 삭제`}
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={16} />
              </button>
            </>
          ))}
      </div>
      {linkedItems.length > 0 && (
        <button
          className={styles.srOnlyAction}
          onClick={() =>
            go({ page: 'detail', id: notice.id, tab: 'checklist', itemId: linkedItems[0].id })
          }
        >
          이 서류와 연결된 요건 열기
        </button>
      )}
    </article>
  )
}

function Documents({
  preview,
  live,
  busy,
  documentsReady,
  documentPending,
  reloadDocuments,
  download,
  notice,
  route,
  upload,
  remove,
  go,
  openEvidence,
}: DetailProps & {
  documentsReady: boolean
  openEvidence: (evidence: Evidence) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<HTMLDivElement>(null)
  const inputId = useId()
  const [pending, selectFile] = useState<File | null>(null)
  const [replacesId, setReplacesId] = useState<string | undefined>()
  const budgetDocuments = documentsReady && !documentPending ? notice.documents : null
  const [validation, setValidation] = useState<{
    file: File
    documents: Doc[]
    replacesId?: string
    error: string | null
  }>()
  function setPending(file: File | null) {
    setValidation(undefined)
    selectFile(file)
  }
  useEffect(() => {
    if (!live || !pending || !budgetDocuments) return
    let stopped = false
    void validatePdf(pending, budgetDocuments, replacesId).then((error) => {
      if (!stopped) setValidation({ file: pending, documents: budgetDocuments, replacesId, error })
    })
    return () => { stopped = true }
  }, [live, pending, budgetDocuments, replacesId])
  const checked = validation?.file === pending && validation?.documents === budgetDocuments &&
    validation.replacesId === replacesId ? validation : undefined
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const item = notice.items.find((candidate) => candidate.id === route.itemId)
  const currentDocuments = documentsReady ? currentDocs(notice.documents) : []
  const previousDocuments = documentsReady ? notice.documents.filter((doc) => !currentDocuments.includes(doc)) : []
  const target = currentDocuments.find((doc) => doc.id === replacesId)
  const reviewing = !budgetDocuments || busy || notice.phase === 'REVIEWING' || !!notice.historical
  const canUpload = !reviewing && (!replacesId || !!target) && (!live || checked?.error === null)
  const [loadingExample, setLoadingExample] = useState(false)
  async function selectExample() {
    setError('')
    setLoadingExample(true)
    try {
      const response = await fetch('./example-proof.docx')
      if (!response.ok) throw new Error()
      setPending(new File([await response.blob()], '추가 실적증명서 (데모용).docx'))
    } catch {
      setError('예시 파일을 불러오지 못했어요. 다시 시도해 주세요.')
    } finally {
      setLoadingExample(false)
    }
  }
  const collect = (files: FileList | null) => {
    if (reviewing) return
    setError('')
    setMessage('')
    if (!files?.length) return
    setPending(null)
    if (files.length > 1) {
      setError('한 번에 파일 하나씩 추가해 주세요.')
      return
    }
    const file = files[0]
    if (!live && !/\.(pdf|hwp|hwpx|doc|docx|xls|xlsx|png|jpe?g)$/i.test(file.name)) {
      setError('PDF, HWP, HWPX, Word, Excel 또는 이미지 파일을 선택해 주세요.')
      return
    }
    if (file.size === 0) {
      setError('내용이 비어 있는 파일이에요. 다른 파일을 선택해 주세요.')
      return
    }
    if (!live && file.size > 20 * 1024 * 1024) {
      setError('파일당 20 MB 이하로 추가해 주세요.')
      return
    }
    setPending(file)
  }
  const handleInput = (event: ChangeEvent<HTMLInputElement>) => {
    collect(event.currentTarget.files)
    event.currentTarget.value = ''
  }
  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    setDragging(false)
    collect(event.dataTransfer.files)
  }
  const replace = (doc: Doc) => {
    if (reviewing) {
      setMessage('재검토가 끝난 뒤 파일을 교체해 주세요.')
      return
    }
    setReplacesId(doc.id)
    setPending(null)
    setError('')
    setMessage('')
    uploadRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    inputRef.current?.click()
  }
  return (
    <div className={styles.contentGrid}>
      <div className={styles.documentMain}>
        {!notice.historical && item && (
          <section className={styles.contextBanner}>
            <span className={styles.contextIcon}>
              <FilePlus2 size={20} />
            </span>
            <div>
              <span>이 요건을 보완하고 있어요</span>
              <h3>{item.title}</h3>
              <p>{item.nextAction}</p>
            </div>
            <button
              className={styles.iconButton}
              onClick={() => go({ page: 'detail', id: notice.id, tab: 'checklist', itemId: item.id })}
              aria-label="관련 검토 항목으로 돌아가기"
            >
              <ArrowUpRight size={19} />
            </button>
          </section>
        )}
        {!notice.historical && (
          <section className={styles.card} aria-labelledby="upload-heading" ref={uploadRef}>
            <div className={styles.cardHeading}>
              <div>
                <h2 id="upload-heading">{target ? '서류 교체하기' : '검토할 서류 추가'}</h2>
                <p>
                  {target
                    ? '보완한 파일을 올리면 선택한 기존 서류를 교체합니다.'
                    : live
                      ? '필요한 증빙을 모두 올린 뒤 서류 검토를 실행하세요.'
                      : '증빙을 추가하면 현재 공고의 요건으로 다시 검토해요.'}
                </p>
              </div>
              <span className={styles.purpleIcon}>
                <FilePlus2 size={20} />
              </span>
            </div>
            <div className={styles.uploadBody}>
              {target && (
                <div className={styles.replaceBanner}>
                  <RefreshCw size={15} />
                  <div>
                    <span>교체할 기존 서류</span>
                    <strong>{target.name}</strong>
                  </div>
                  <button
                    className={styles.quietButton}
                    onClick={() => {
                      setReplacesId(undefined)
                      setPending(null)
                    }}
                  >
                    교체 취소
                  </button>
                </div>
              )}
              <input
                ref={inputRef}
                id={inputId}
                className={styles.srOnly}
                type="file"
                accept={live ? '.pdf,application/pdf' : '.pdf,.hwp,.hwpx,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg'}
                onChange={handleInput}
                disabled={reviewing}
                aria-describedby={`${inputId}-help`}
              />
              <label
                htmlFor={inputId}
                className={`${styles.dropzone} ${dragging ? styles.dragging : ''} ${reviewing ? styles.disabledDropzone : ''}`}
                onDragOver={(event) => {
                  event.preventDefault()
                  if (!reviewing) setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                tabIndex={reviewing ? -1 : 0}
                role="button"
                aria-disabled={reviewing}
                onKeyDown={(event: KeyboardEvent<HTMLLabelElement>) => {
                  if (!reviewing && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault()
                    inputRef.current?.click()
                  }
                }}
              >
                <span className={styles.uploadIcon}>
                  {!budgetDocuments ? (
                    <CircleAlert size={26} />
                  ) : reviewing ? (
                    <LoaderCircle size={26} className={styles.spin} />
                  ) : (
                    <UploadCloud size={27} />
                  )}
                </span>
                <strong>
                  {documentPending
                    ? '이전 전송 결과를 먼저 확인해 주세요'
                    : !documentsReady
                      ? '서류 목록을 다시 불러와 주세요'
                      : busy
                        ? '요청을 처리하고 있어요'
                        : reviewing
                          ? '추가한 서류를 재검토 중이에요'
                          : '파일을 이곳에 놓거나 클릭해 주세요'}
                </strong>
                <span id={`${inputId}-help`}>
                  {busy
                    ? '잠시만 기다려 주세요.'
                    : live
                      ? 'PDF만 가능 · 한 번에 한 파일 · 공고별 최대 300 MiB'
                      : reviewing
                        ? '검토가 끝나면 결과가 자동으로 바뀝니다.'
                        : 'PDF, HWP, HWPX, Word, Excel, 이미지 · 파일당 최대 20 MB'}
                </span>
                {!reviewing && (
                  <span className={styles.uploadChoose}>
                    파일 선택
                    <ArrowUpRight size={13} />
                  </span>
                )}
              </label>
              {!live &&
                notice.id === 'system' &&
                !reviewing &&
                !pending &&
                !target &&
                notice.items.some((i) => i.id === 'proof' && i.status === 'NEEDS_UPDATE') && (
                  <button
                    className={styles.sampleProof}
                    onClick={selectExample}
                    disabled={loadingExample}
                  >
                    <FilePlus2 size={16} aria-hidden="true" />
                    {loadingExample ? '예시 파일 준비 중…' : '예시 실적증명서 선택'}
                  </button>
                )}
              {live && (
                <UploadBudget documents={budgetDocuments} replacesId={replacesId} pending={pending} />
              )}
              {checked?.error && (
                <p role="alert" className={styles.uploadError}>{checked.error}</p>
              )}
              {pending && (
                <div className={styles.pendingFile}>
                  <FileText size={19} />
                  <div>
                    <strong>{pending.name}</strong>
                    <span>
                      {fileSize(pending.size)} · {target ? '기존 서류를 교체할 파일' : '새로 추가할 증빙'}
                    </span>
                  </div>
                  <button
                    className={styles.iconButton}
                    aria-label="선택한 파일 취소"
                    onClick={() => setPending(null)}
                  >
                    <X size={16} />
                  </button>
                  <button
                    className={styles.primaryButton}
                    disabled={!canUpload}
                    onClick={() => {
                      if (!canUpload) return
                      upload(pending, target?.id)
                      if (!live)
                        setMessage(
                          `${pending.name} ${target ? '교체' : '추가'} 요청을 보냈어요. 재검토 결과를 확인해 주세요.`,
                        )
                      setPending(null)
                      setReplacesId(undefined)
                    }}
                  >
                    {live
                      ? target
                        ? '서류 교체'
                        : '서류 추가'
                      : target
                        ? '교체하고 재검토'
                        : '추가하고 재검토'}
                    <ArrowRight size={14} />
                  </button>
                </div>
              )}
              {documentsReady && replacesId && !target && (
                <p role="alert" className={styles.uploadError}>
                  교체할 파일이 변경되었어요.{' '}
                  <button
                    onClick={() => {
                      setPending(null)
                      setReplacesId(undefined)
                    }}
                  >
                    교체 취소
                  </button>
                </p>
              )}
              {error && (
                <p role="alert" className={styles.uploadError}>
                  <CircleAlert size={15} />
                  {error}
                </p>
              )}
              {message && (
                <p className={styles.uploadMessage} role="status">
                  <Info size={15} />
                  {message}
                </p>
              )}
              <p className={styles.uploadFootnote}>
                <ShieldCheck size={14} aria-hidden="true" />
                {live
                  ? '검토할 파일을 서버에 업로드합니다. 실제 입찰 제출은 나라장터에서 진행하세요.'
                  : '데모에서는 파일명으로 검토를 시뮬레이션합니다. 예시 파일만 사용하세요. 실제 제출은 나라장터에서 진행하세요.'}
              </p>
            </div>
          </section>
        )}
        {notice.historical && notice.reviewDocumentIds && (
          <section className={styles.card}>
            <div className={styles.cardHeading}>
              <div>
                <h2>선택한 검토에 사용한 서류</h2>
                {notice.reviewDocumentIds.map((id) => {
                  const doc = notice.documents.find((d) => d.id === id)
                  return (
                    <div key={id} className={styles.noticeMeta}>
                      {doc ? (
                        <>
                          <span>{doc.name}</span>
                          <DownloadFile preview={preview} doc={doc} live={live} download={download} />
                        </>
                      ) : (
                        <span>파일 정보 없음 · {id}</span>
                      )}
                    </div>
                  )
                })}
                {!notice.reviewDocumentIds.length && <p>연결된 검토 서류가 없습니다.</p>}
              </div>
            </div>
          </section>
        )}
        <section className={styles.card} aria-labelledby="documents-heading">
          <div className={styles.cardHeading}>
            <div>
              <h2 id="documents-heading">
                현재 검토 서류 {documentsReady && <span className={styles.headingCount}>{currentDocuments.length}</span>}
              </h2>
              <p>
                {notice.historical
                  ? '최신 공고의 현재 파일입니다. 이전 검토에 사용한 서류와 다를 수 있습니다.'
                  : '현재 공고의 검토에 사용하는 서류입니다.'}
              </p>
            </div>
          </div>
          {!documentsReady ? (
            <EmptyState icon={CircleAlert} title="서류 목록을 불러오지 못했어요">
              {reloadDocuments && (
                <button type="button" className={styles.textButton} disabled={busy} onClick={reloadDocuments}>
                  서류 목록 다시 조회 <RefreshCw size={14} />
                </button>
              )}
            </EmptyState>
          ) : currentDocuments.length ? (
            <div className={styles.documentList}>
              {[...currentDocuments]
                .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
                .map((doc) => (
                  <DocumentRow
                    key={doc.id}
                    live={live}
                    busy={reviewing}
                    preview={preview}
                    download={download}
                    doc={doc}
                    notice={notice}
                    remove={remove}
                    replace={replace}
                    go={go}
                    openEvidence={openEvidence}
                  />
                ))}
            </div>
          ) : documentPending ? (
            <EmptyState icon={FolderOpen} title="저장 결과 확인이 필요해요">
              <p>저장한 서류가 목록에 늦게 나타날 수 있어요.</p>
            </EmptyState>
          ) : (
            <EmptyState icon={FolderOpen} title="아직 추가한 서류가 없어요">
              {!notice.historical && (
                <>
                  <p>필요한 증빙을 하나씩 추가해 검토를 시작하세요.</p>
                  <button className={styles.textButton} disabled={reviewing} onClick={() => inputRef.current?.click()}>
                    첫 서류 추가하기 <ArrowRight size={14} />
                  </button>
                </>
              )}
            </EmptyState>
          )}
          {previousDocuments.length > 0 && (
            <details className={styles.documentHistory}>
              <summary>
                <History size={15} />
                {live ? '검토에서 제외된 서류' : '교체 전 서류'} <span>{previousDocuments.length}</span>
                <ChevronDown size={15} />
              </summary>
              <p>아래 파일은 현재 검토에서 제외됩니다.</p>
              {previousDocuments.map((doc) => (
                <div key={doc.id}>
                  <FileText size={16} />
                  <span>
                    <strong>{doc.name}</strong>
                    <small>
                      {fileSize(doc.size)} · {dateText(doc.uploadedAt)} 추가
                    </small>
                  </span>
                  <DownloadFile preview={preview} doc={doc} live={live} download={download} />
                  <span className={styles.badge}>{live ? '제외' : '교체됨'}</span>
                </div>
              ))}
            </details>
          )}
        </section>
      </div>
      <aside className={styles.aside}>
        <section className={`${styles.card} ${styles.summaryCard}`}>
          <div className={styles.asideHeading}>
            <span className={styles.purpleIcon}>
              <FileCheck2 size={19} />
            </span>
            <h2>서류 보완 순서</h2>
          </div>
          <ol className={styles.steps}>
            <li>
              <span>1</span>
              <div>
                <strong>필요한 증빙 확인</strong>
                <p>체크리스트의 공고 근거를 확인해요.</p>
              </div>
            </li>
            <li>
              <span>2</span>
              <div>
                <strong>파일 추가 또는 교체</strong>
                <p>추가 증빙은 새 파일로, 수정본은 기존 파일 교체로 올려요.</p>
              </div>
            </li>
            <li>
              <span>3</span>
              <div>
                <strong>{live ? '서류 검토 실행 및 결과 확인' : '재검토 결과 확인'}</strong>
                <p>
                  {live
                    ? '모든 서류를 올린 뒤 서류 검토를 실행해 결과를 확인해요.'
                    : '결과가 갱신되면 보완된 요건을 확인해요.'}
                </p>
              </div>
            </li>
          </ol>
          <button
            className={styles.fullButton}
            onClick={() => go({ page: 'detail', id: notice.id, tab: 'checklist', itemId: item?.id })}
          >
            체크리스트로 돌아가기
            <ArrowRight size={15} />
          </button>
        </section>
        <section className={styles.helpCard}>
          <Info size={18} />
          <div>
            <h3>추가와 교체를 구분하세요</h3>
            <p>
              새 증빙은 기존 서류와 함께 검토합니다. 교체는 선택한 기존 서류 대신 새 파일을 사용합니다.
            </p>
          </div>
        </section>
      </aside>
    </div>
  )
}

function Submission({ notice, mark, go, live, busy }: DetailProps) {
  const [message, setMessage] = useState('')
  const done = notice.units.filter((unit) => unit.markedAt).length
  const checklistReady = notice.checklistStatus
    ? notice.checklistStatus === 'READY'
    : notice.items.length > 0
  const canMark = !busy && !notice.historical && notice.revision !== null && checklistReady
  const blockedReason = notice.historical
    ? '이전 기록은 조회만 할 수 있어요.'
    : busy
      ? '변경사항을 처리하고 있어요.'
      : notice.revision === null
        ? '공식 차수가 확인된 후 제출 여부를 표시할 수 있어요.'
        : '체크리스트가 준비되면 제출 여부를 표시할 수 있어요.'
  return (
    <div className={styles.contentGrid}>
      <section className={styles.card} aria-labelledby="submission-heading">
        <div className={styles.cardHeading}>
          <div>
            <h2 id="submission-heading">제출 여부를 직접 기록하세요</h2>
            <p>공식 차수 {notice.revision ?? '미확인'} · 실제 제출 후 제출 단위별로 표시해 주세요.</p>
          </div>
          <span className={styles.purpleIcon}>
            <CheckCheck size={21} />
          </span>
        </div>
        <div className={styles.submissionNotice}>
          <Info size={18} />
          <p>
            이 표시는 사용자가 남기는 기록입니다. 실제 접수 여부와 접수증은{' '}
            <a href="https://www.g2b.go.kr/" target="_blank" rel="noreferrer">
              나라장터
              <ArrowUpRight size={13} />
            </a>
            에서 확인해 주세요.
          </p>
        </div>
        {!canMark && (
          <p className={styles.submissionMessage} role="status">
            {blockedReason}
          </p>
        )}
        {notice.units.length ? (
          <div className={styles.unitList}>
            {notice.units.map((unit) => (
              <article
                className={`${styles.unit} ${unit.markedAt ? styles.markedUnit : ''}`}
                key={unit.code}
              >
                <span className={styles.unitIcon}>
                  {unit.markedAt ? <CheckCheck size={21} /> : <FileText size={21} />}
                </span>
                <div className={styles.unitInfo}>
                  <h3>{unit.label}</h3>
                  {unit.applicability && <p>적용 대상 · {unit.applicability}</p>}
                  {unit.markedAt ? (
                    <>
                      <span className={`${styles.badge} ${styles.met}`}>
                        <Check size={13} />
                        제출 완료 · 직접 표시
                      </span>
                      <p>
                        <time dateTime={unit.markedAt}>{dateText(unit.markedAt)}</time>에 표시
                      </p>
                    </>
                  ) : (
                    <p>제출 여부 미확인</p>
                  )}
                </div>
                <button
                  className={unit.markedAt ? styles.smallButton : styles.primaryButton}
                  disabled={!canMark}
                  title={!canMark ? blockedReason : undefined}
                  aria-label={`${unit.label} ${unit.markedAt ? '제출 완료 표시 해제' : '제출 완료로 직접 표시'}`}
                  onClick={() => {
                    mark(unit.code, !unit.markedAt)
                    if (!live)
                      setMessage(
                        `${unit.label}: ${unit.markedAt ? '제출 완료 표시를 해제했어요.' : '제출 완료로 직접 표시했어요.'}`,
                      )
                  }}
                >
                  {unit.markedAt ? (
                    <>
                      <RefreshCw size={14} />
                      표시 해제
                    </>
                  ) : (
                    <>
                      <Check size={15} />
                      제출 완료 표시
                    </>
                  )}
                </button>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState icon={CheckCheck} title="제출 단위가 아직 확인되지 않았어요">
            <p>공고 정보에서 제출 단위가 확인되면 표시할 수 있어요.</p>
          </EmptyState>
        )}
        {message && (
          <p className={styles.submissionMessage} role="status">
            {message}
          </p>
        )}
        <div className={styles.submissionFooter}>
          <ShieldCheck size={16} />
          <p>서류 업로드와 요건 충족은 제출 완료를 뜻하지 않습니다.</p>
        </div>
      </section>
      <aside className={styles.aside}>
        <section className={`${styles.card} ${styles.summaryCard}`}>
          <div className={styles.asideHeading}>
            <span className={styles.purpleIcon}>
              <CheckCheck size={19} />
            </span>
            <h2>나의 제출 기록</h2>
          </div>
          <div className={styles.progressSummary}>
            <strong>
              {done}
              <span> / {notice.units.length}</span>
            </strong>
            <span>단위 직접 표시</span>
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-label="직접 표시한 제출 단위"
            aria-valuenow={done}
            aria-valuemin={0}
            aria-valuemax={notice.units.length || 1}
          >
            <span style={{ width: `${notice.units.length ? (done / notice.units.length) * 100 : 0}%` }} />
          </div>
          <p className={styles.smallNote}>
            {done === notice.units.length && done > 0
              ? '모든 단위에 제출 완료를 표시했어요. 실제 접수증도 확인해 주세요.'
              : '제출을 마친 단위만 완료로 표시해 주세요.'}
          </p>
          {live && !notice.historical && done > 0 && done === notice.units.length && (
            <p className={styles.smallNote}>
              이번 차수에 보완할 항목이 없으면 마감 알림을 생략해요. 차수가 바뀌면 제출 여부를 다시 표시해 주세요.
            </p>
          )}
          <a className={styles.fullButton} href="https://www.g2b.go.kr/" target="_blank" rel="noreferrer">
            나라장터 열기
            <ArrowUpRight size={15} />
          </a>
        </section>
        <section className={styles.helpCard}>
          <FileCheck2 size={18} />
          <div>
            <h3>제출 전 마지막 확인</h3>
            <p>최신 공고 차수와 마감, 정정된 요건을 확인한 뒤 제출해 주세요.</p>
            <button
              className={styles.textButton}
              onClick={() => go({ page: 'detail', id: notice.id, tab: 'checklist' })}
            >
              체크리스트 확인
              <ArrowRight size={14} />
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}

function sourceLink(url?: string | null) {
  return url && /^https?:\/\//i.test(url) ? url : undefined
}
function NoticeControls({ notice, attachment, preview, selectVersion, untrack, busy }: DetailProps) {
  const [confirm, setConfirm] = useState(false)
  const { versionId, versions, history, reviewId } = notice
  const latest = versions?.[0]
  const collectionIncomplete = !!notice.collectionStatus && notice.collectionStatus !== 'READY'
  return (
    <>
      <div className={styles.controls}>
        {selectVersion && versions?.length && versionId ? (
          <label>
            공고 버전
            <select
              disabled={busy}
              value={versionId}
              onChange={(event) => selectVersion(event.target.value)}
            >
              {versions.map((version) => (
                <option value={version.id} key={version.id}>
                  V{version.versionNumber} · 차수 {version.officialRevision ?? '미확인'}
                  {version.id === latest?.id ? (collectionIncomplete ? ' (마지막 수집본)' : ' (최신)') : ''}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {selectVersion && versionId && history?.length ? (
          <label>
            검토 이력
            <select
              disabled={busy}
              value={reviewId ?? ''}
              onChange={(event) => selectVersion(versionId, event.target.value || undefined)}
            >
              <option value="">최신 검토</option>
              {history.map((run) => (
                <option value={run.reviewId} key={run.reviewId}>
                  {dateText(run.createdAt)} · {stateLabels[run.status]} · {run.reviewId}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {sourceLink(notice.sourceUrl) && (
          <a
            href={sourceLink(notice.sourceUrl)}
            target="_blank"
            rel="noreferrer"
            className={styles.textButton}
          >
            공고 원문
            <ArrowUpRight size={14} />
          </a>
        )}
        {untrack && !notice.historical && !confirm && (
          <button className={styles.quietButton} disabled={busy} onClick={() => setConfirm(true)}>
            추적 해제
          </button>
        )}
      </div>
      {confirm && !notice.historical && (
        <div className={styles.deleteConfirm}>
          <span>이 공고의 추적을 해제하고 내 공고 목록에서 제외할까요?</span>
          <button disabled={busy} className={styles.dangerButton} onClick={untrack}>
            추적 해제 확인
          </button>
          <button className={styles.quietButton} onClick={() => setConfirm(false)}>
            취소
          </button>
        </div>
      )}
      {notice.historical && (
        <div className={styles.noticeMeta}>
          이전 기록을 보고 있어요. 조회만 가능합니다.
          {selectVersion && latest && (
            <button
              disabled={busy}
              className={styles.textButton}
              onClick={() => selectVersion(latest.id)}
            >
              최신 기록 보기
            </button>
          )}
        </div>
      )}
      <Attachments notice={notice} attachment={attachment} preview={preview} />
    </>
  )
}

function DetailContent(props: DetailProps) {
  const { notice, route, go, now } = props
  const tab = route.tab ?? 'checklist'
  const [preview, setPreview] = useState<PreviewTarget>()
  const [evidence, setEvidence] = useState<Evidence | null>(null)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const remaining = daysLeft(notice.deadline, now)
  const documentsReady = !props.live || notice.documentLoadState === 'READY'
  const documentsSettled = documentsReady && !props.documentPending
  const documentCount = documentsReady ? currentDocs(notice.documents).length : undefined
  const collectionIncomplete = !!notice.collectionStatus && notice.collectionStatus !== 'READY'
  const previousCollection = collectionIncomplete && !!notice.versionId
  const pending =
    notice.phase === 'READY' || (!props.live && notice.phase === 'REVIEWING')
      ? notice.items.filter((item) => !item.unreviewed && item.status !== 'MET').length
      : 0
  const alertChange =
    notice.changes.find(
      (change) =>
        (!change.toVersionId || change.toVersionId === notice.versionId) &&
        change.itemId &&
        notice.items.some((item) => item.id === change.itemId && item.status !== 'MET'),
    ) ?? notice.changes[0]
  const canStartReview =
    Boolean(props.startReview) &&
    !notice.historical &&
    documentsSettled &&
    !notice.unavailable?.includes('검토 결과') &&
    notice.checklistStatus === 'READY' &&
    documentCount !== undefined && documentCount > 0 &&
    (notice.phase === 'NOT_REQUESTED' || notice.phase === 'FAILED')
  const phaseContent =
    documentsSettled && notice.phase === 'NO_UPLOADS'
      ? {
          title: '검토할 서류가 없어요',
          text: props.live
            ? '검토 서류 탭에서 필요한 증빙을 모두 올린 뒤 서류 검토를 실행하세요.'
            : '검토 서류 탭에서 증빙 파일을 추가하면 서류 검토가 시작됩니다.',
          icon: FilePlus2,
        }
      : documentsSettled && notice.phase === 'NOT_REQUESTED'
        ? {
            title: '서류 검토를 시작할 수 있어요',
            text: `현재 검토 서류 ${documentCount}건을 공고 요건과 대조해 검토할 수 있어요.`,
            icon: FileCheck2,
          }
        : notice.phase === 'WAITING_FOR_CHECKLIST'
        ? {
            title: '체크리스트를 기다리고 있어요',
            text: '공고 요건이 준비되면 서류를 검토합니다.',
            icon: LoaderCircle,
          }
        : notice.phase === 'QUEUED'
          ? { title: '서류 검토 대기 중', text: '검토 요청이 접수되었습니다.', icon: Clock3 }
          : notice.phase === 'RUNNING'
            ? {
                title: '서류를 검토하고 있어요',
                text: '공고 요건과 검토 서류를 대조하고 있습니다.',
                icon: LoaderCircle,
              }
            : notice.phase === 'COLLECTING'
              ? {
                  title: notice.collectionStatus === 'QUEUED' ? '원본 수집 대기' : '공고와 첨부 문서를 수집하고 있어요',
                  text: previousCollection
                    ? '새 원본을 수집하고 있어요. 지금 보이는 공고 정보와 첨부 파일은 마지막 수집본이에요.'
                    : '원본이 저장되면 공고명, 공식 차수, 기관, 마감일을 표시해요.',
                  icon: LoaderCircle,
                }
              : notice.phase === 'REVIEWING'
                ? {
                    title: '최신 서류로 다시 검토하고 있어요',
                    text: `아래 결과는 V${notice.version} 기준의 이전 검토 결과일 수 있어요. 완료되면 자동으로 갱신됩니다.`,
                    icon: LoaderCircle,
                  }
                : notice.phase === 'FAILED'
                  ? {
                      title: collectionIncomplete ? '원본 수집에 실패했어요' : '검토 결과를 불러오지 못했어요',
                      text: collectionIncomplete
                        ? (previousCollection
                          ? '지금 보이는 공고 정보와 첨부 파일은 마지막 수집본이에요. 공고번호를 확인하고 원문 수집을 다시 요청할 수 있어요.'
                          : '공고번호를 확인하고 원문 수집을 다시 요청할 수 있어요.')
                        : '현재 표시된 내용을 최신 결과로 판단하지 마세요. 잠시 후 공고를 다시 열어 확인해 주세요.',
                      icon: CircleAlert,
                    }
                  : null
  const selectTab = (next: Tab) => go({ page: 'detail', id: notice.id, tab: next })
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    selectTab(tabs[next].id)
    tabRefs.current[next]?.focus()
  }
  return (
    <div className={styles.detail}>
      <section className={`${styles.card} ${styles.noticeHeader}`} aria-labelledby="notice-title">
        <div className={styles.noticeMain}>
          <div className={styles.noticeEyebrow}>
            <span
              className={`${styles.badge} ${notice.status === 'ACTIVE' ? styles.met : notice.status === 'ENDED' ? styles.neutral : styles.check}`}
            >
              {notice.status === 'ACTIVE' ? (
                <Circle size={7} fill="currentColor" />
              ) : notice.status === 'ENDED' ? (
                <Check size={13} />
              ) : (
                <Info size={13} />
              )}
              {notice.status === 'ACTIVE'
                ? '진행 중'
                : notice.status === 'ENDED'
                  ? '종료된 공고'
                  : '상태 미확인'}
            </span>
            <span>{notice.agency}</span>
            {notice.demandAgency && <span>수요기관 · {notice.demandAgency}</span>}
          </div>
          <h1 id="notice-title">{notice.title}</h1>
          <div className={styles.noticeMeta}>
            <span>
              공고번호 <strong>{notice.number}</strong>
            </span>
            {notice.revision && (
              <span>
                {previousCollection ? '마지막 수집 차수' : '공식 차수'} <strong>{notice.revision}</strong>
              </span>
            )}
            {notice.versionId && <span className={styles.versionTag}>내부 버전 V{notice.version}</span>}
            {notice.checklistStatus && <span>체크리스트 {stateLabels[notice.checklistStatus]}</span>}
          </div>
          <NoticeControls {...props} preview={props.readPdf && setPreview} />
        </div>
        <div className={styles.deadlineBlock}>
          <span>
            <CalendarDays size={14} />
            {previousCollection ? '마지막 수집본 마감' : '입찰 마감'} <small>KST</small>
          </span>
          <strong>{dateText(notice.deadline)}</strong>
          <span className={styles.deadlineBottom}>
            {notice.status === 'ENDED' ||
            (notice.deadline !== null && Date.parse(notice.deadline) <= Date.parse(now)) ? (
              <span className={`${styles.badge} ${styles.neutral}`}>마감 종료</span>
            ) : remaining === null ? (
              <span className={`${styles.badge} ${styles.check}`}>마감 미확인</span>
            ) : (
              <span className={`${styles.badge} ${remaining <= 3 ? styles.update : styles.purpleBadge}`}>
                {remaining === 0 ? '오늘 마감' : `D-${remaining}`}
              </span>
            )}
            <span>한국 시간 기준</span>
          </span>
        </div>
      </section>
      {phaseContent && (
        <div
          className={`${styles.phaseBanner} ${notice.phase === 'FAILED' ? styles.failureBanner : ''}`}
          role="status"
        >
          <phaseContent.icon
            size={20}
            className={phaseContent.icon === LoaderCircle ? styles.spin : ''}
          />
          <div>
            <strong>{phaseContent.title}</strong>
            <p>{phaseContent.text}</p>
            {notice.collectionStatus === 'FAILED' && (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => go({ page: 'notices', filter: 'import', noticeNumber: notice.number })}
              >
                이 번호로 공고 등록 열기
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          {canStartReview && props.startReview && (
            <button
              type="button"
              className={styles.primaryButton}
              disabled={props.busy}
              onClick={props.startReview}
            >
              <FileCheck2 size={15} aria-hidden="true" />
              {notice.phase === 'FAILED' ? '서류 검토 다시 실행' : '서류 검토 실행'}
            </button>
          )}
        </div>
      )}
      {notice.failure && (
        <div role="alert" className={`${styles.phaseBanner} ${styles.failureBanner}`}>
          <CircleAlert size={18} />
          <div>
            <p>{notice.failure}</p>
          </div>
        </div>
      )}
      {notice.status === 'UNKNOWN' && (
        <div className={styles.phaseBanner}>
          <Info size={20} />
          <div>
            <strong>공고의 진행 상태를 직접 확인해 주세요</strong>
            <p>현재 진행 여부가 확인되지 않았어요. 최신 공고 정보는 나라장터에서 확인할 수 있습니다.</p>
          </div>
          <a className={styles.textButton} href="https://www.g2b.go.kr/" target="_blank" rel="noreferrer">
            나라장터
            <ArrowUpRight size={14} />
          </a>
        </div>
      )}
      {alertChange && tab === 'checklist' && (
        <div className={styles.changeBanner}>
          <span className={styles.changeBannerIcon}>
            <History size={20} />
          </span>
          <div>
            <strong>최근 정정 내역</strong>
            <p>{alertChange.summary}</p>
          </div>
          <button
            className={styles.textButton}
            onClick={() => go({ page: 'detail', id: notice.id, tab: 'changes', itemId: alertChange.id })}
          >
            전후 비교
            <ArrowRight size={15} />
          </button>
        </div>
      )}
      <div className={styles.tabBar} role="tablist" aria-label="공고 상세 메뉴">
        {tabs.map(({ id, label, icon: Icon }, index) => (
          <button
            ref={(element) => {
              tabRefs.current[index] = element
            }}
            key={id}
            type="button"
            id={`tab-${id}`}
            role="tab"
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onKeyDown={(event) => onTabKeyDown(event, index)}
            onClick={() => selectTab(id)}
            className={`${styles.tab} ${tab === id ? styles.activeTab : ''}`}
          >
            <Icon size={17} aria-hidden="true" />
            {label}
            {id === 'checklist' && pending > 0 && <span>{pending}</span>}
            {id === 'changes' && notice.changes.length > 0 && <span>{notice.changes.length}</span>}
            {id === 'documents' && documentsReady && <span>{documentCount}</span>}
          </button>
        ))}
      </div>
      <div
        id={`panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        tabIndex={0}
        className={styles.tabPanel}
      >
        {tab === 'checklist' && (
          <Checklist
            key={route.itemId ?? 'all'}
            notice={notice}
            route={route}
            go={go}
            openEvidence={setEvidence}
          />
        )}
        {tab === 'changes' && (
          <Changes
            loadPrevious={props.loadPrevious}
            key={route.itemId ?? 'all'}
            notice={notice}
            route={route}
            go={go}
            openEvidence={setEvidence}
          />
        )}
        {tab === 'documents' &&
          (notice.version > 0 && !collectionIncomplete ? (
            <Documents {...props} documentsReady={documentsReady} preview={props.readPdf && setPreview} openEvidence={setEvidence} />
          ) : (
            <EmptyState title="공고 수집 후 서류를 추가할 수 있어요">
              <p>공고 버전과 제출 요건을 확인한 뒤 다시 시도해 주세요.</p>
            </EmptyState>
          ))}
        {tab === 'submission' && <Submission {...props} />}
      </div>
      {preview && props.readPdf && (
        <PdfDialog target={preview} read={props.readPdf} close={() => setPreview(undefined)} />
      )}
      {evidence && (
        <EvidenceDialog
          {...props}
          preview={props.readPdf && setPreview}
          evidence={evidence}
          close={() => setEvidence(null)}
        />
      )}
    </div>
  )
}

export default function NoticeDetail(props: DetailProps) {
  return (
    <DetailContent
      key={[props.notice.id, props.notice.versionId, props.notice.reviewId].join('/')}
      {...props}
    />
  )
}
