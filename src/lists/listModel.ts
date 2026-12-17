import type { Change, Doc, Item, Notice } from '../model'
import { currentDocs } from '../workflow.ts'
import { daysLeft } from '../data.ts'

export type ListPage = 'notices' | 'changes' | 'tasks' | 'documents'
export type Tone = 'purple' | 'orange' | 'blue' | 'green' | 'muted' | 'red'
type PendingItem = Item & { status: Exclude<Item['status'], 'MET'> }
export interface TaskRow {
  notice: Notice
  item: PendingItem
  deadline: string | null
}
export interface ChangeRow {
  notice: Notice
  change: Change
}
export interface DocumentRow {
  notice: Notice
  document: Doc
  replaced: boolean
}

export const itemLabels = {
  MET: '충족',
  NEEDS_UPDATE: '보완 필요',
  MISSING: '검토 파일에서 확인되지 않음',
  CHECK: '직접 확인 필요',
} as const

export const itemTones = {
  MET: 'green',
  NEEDS_UPDATE: 'orange',
  MISSING: 'red',
  CHECK: 'blue',
} as const

function pending(item: Item): item is PendingItem {
  return !item.unreviewed && item.status !== 'MET'
}

export function comparisonNote(notices: Notice[]): string {
  const failed = notices.filter((n) => n.comparisonStatus === 'FAILED').length
  const running = notices.filter(
    (n) => n.comparisonStatus === 'QUEUED' || n.comparisonStatus === 'RUNNING',
  ).length
  return [running && `정정 비교 중 ${running}건`, failed && `정정 비교 실패 ${failed}건`]
    .filter(Boolean)
    .join(' · ')
}

export function tasksFor(notices: Notice[]): TaskRow[] {
  return notices.flatMap((notice) =>
    notice.status === 'ACTIVE' && notice.phase === 'READY'
      ? notice.items.filter(pending).map((item) => {
          const due = item.requirement?.dueAt
          const deadline =
            due &&
            Number.isFinite(Date.parse(due)) &&
            (!notice.deadline || Date.parse(due) < Date.parse(notice.deadline))
              ? due
              : notice.deadline
          return { notice, item, deadline }
        })
      : [],
  )
}

export function changesFor(notices: Notice[]): ChangeRow[] {
  return notices.flatMap((notice) => notice.changes.map((change) => ({ notice, change })))
}

export function documentsFor(notices: Notice[]): DocumentRow[] {
  return notices.flatMap((notice) => {
    const current = new Set(currentDocs(notice.documents))
    return notice.documents.map((document) => ({ notice, document, replaced: !current.has(document) }))
  })
}

export type DeadlineInfo = Pick<Notice, 'deadline' | 'status'>

export function isUrgent(notice: DeadlineInfo, now: string): boolean {
  const days = daysLeft(notice.deadline, now)
  return (
    notice.status === 'ACTIVE' &&
    days !== null &&
    days >= 0 &&
    days <= 3 &&
    notice.deadline !== null &&
    Date.parse(notice.deadline) >= Date.parse(now)
  )
}

export function needsAttention(notice: Notice): boolean {
  return (
    notice.status === 'UNKNOWN' ||
    notice.phase === 'FAILED' ||
    (notice.status === 'ACTIVE' &&
      (notice.phase === 'NO_UPLOADS' ||
        notice.phase === 'NOT_REQUESTED' ||
        (notice.phase === 'READY' && notice.items.some(pending))))
  )
}

export function matches(query: string, values: (string | null | undefined)[]): boolean {
  const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase('ko-KR')
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean)
  const content = normalize(values.filter(Boolean).join(' '))
  return terms.every((term) => content.includes(term))
}

export function compareDeadlines(
  left: Pick<Notice, 'deadline'>,
  right: Pick<Notice, 'deadline'>,
): number {
  if (left.deadline === right.deadline) return 0
  if (!left.deadline) return 1
  if (!right.deadline) return -1
  return Date.parse(left.deadline) - Date.parse(right.deadline)
}

export function noticeState(notice: Notice): { text: string; tone: Tone } {
  if (notice.status === 'ENDED') return { text: '종료', tone: 'muted' }
  if (notice.status === 'UNKNOWN') return { text: '상태 미확인', tone: 'orange' }
  return { text: '진행 중', tone: 'green' }
}

export function phaseText(notice: Notice): string {
  if (notice.collectionStatus === 'QUEUED') return '원본 수집 대기'
  if (notice.collectionStatus === 'RUNNING') return '원본 수집 중'
  if (notice.collectionStatus === 'FAILED') return '원본 수집 실패 · 상세에서 확인'
  if (notice.phase === 'NO_UPLOADS') return '검토 서류 없음'
  if (notice.phase === 'WAITING_FOR_CHECKLIST') return '체크리스트 준비 중'
  if (notice.phase === 'NOT_REQUESTED') return '서류 검토 실행 전'
  if (notice.phase === 'QUEUED') return '검토 대기 중'
  if (notice.phase === 'RUNNING') return '검토 중'
  if (notice.phase === 'COLLECTING') return '공고 수집 중'
  if (notice.phase === 'REVIEWING') return '새 결과 검토 중'
  if (notice.phase === 'FAILED') return '분석 실패 · 상세에서 확인'
  return '체크리스트 준비됨'
}

export function dueState(notice: DeadlineInfo, now: string): { text: string; tone: Tone } {
  if (notice.status === 'ENDED') return { text: '마감됨', tone: 'muted' }
  if (notice.status === 'UNKNOWN') return { text: '상태 확인 필요', tone: 'muted' }
  const days = daysLeft(notice.deadline, now)
  if (days === null) return { text: '마감 미확인', tone: 'muted' }
  if (notice.deadline && Date.parse(notice.deadline) < Date.parse(now))
    return { text: '기한 경과', tone: 'red' }
  if (days === 0) return { text: '오늘 마감', tone: 'red' }
  return { text: `D-${days}`, tone: days <= 3 ? 'orange' : 'muted' }
}

export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '크기 미확인'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function extensionOf(name: string): string {
  const extension = name.includes('.') ? name.split('.').at(-1)?.toUpperCase() : undefined
  return extension && extension.length <= 5 ? extension : 'FILE'
}
