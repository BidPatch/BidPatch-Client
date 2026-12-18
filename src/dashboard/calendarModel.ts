import { tasksFor } from '../lists/listModel.ts'
import type { Change, Item, Notice } from '../model.ts'

type Revision = {
  type: 'REVISION'
  changes: Change[]
  comparisonStatus: string
  fromVersionId?: string
  toVersionId?: string
}
type Supplement = { type: 'SUPPLEMENT'; items: Item[] }
type Deadline = { type: 'DEADLINE'; labels: string[] }
export type CalendarEvent = { id: string; notice: Notice; at: string } &
  (Revision | Supplement | Deadline)

const dayFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const key = (day: number) => new Date(day).toISOString().slice(0, 10)

function timestamp(iso: string) {
  // Reject rolled-over dates (e.g. February 30) and never use the browser's time zone.
  if (!iso || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(iso)) return NaN
  const date = iso.slice(0, 10)
  const midnight = Date.parse(date)
  if (!Number.isFinite(midnight) || key(midnight) !== date) return NaN
  if (iso.length === 10) return Date.parse(iso + 'T00:00:00+09:00')
  return Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : iso + '+09:00')
}

export function kstDay(iso: string) {
  const time = timestamp(iso)
  return Number.isFinite(time) ? dayFormat.format(time) : ''
}

export function kstTime(iso: string) {
  const time = timestamp(iso)
  return Number.isFinite(time) && iso.length > 10 ? timeFormat.format(time) : ''
}

// The official status can lag behind a deadline until the next server check.
export function pastActiveDeadline(notice: Notice, now: string) {
  const due = notice.deadline
  if (!due || notice.status !== 'ACTIVE' || notice.historical) return false
  if (due.length === 10) return Number.isFinite(timestamp(due)) && due < kstDay(now)
  return timestamp(due) <= timestamp(now)
}

// Calendar day keys are civil dates. UTC arithmetic keeps the grid independent of local DST.
export function monthDays(day: string) {
  const [year, month] = day.split('-').map(Number)
  const first = new Date(Date.UTC(year, month - 1, 1))
  const last = new Date(Date.UTC(year, month, 0))
  const count = Math.ceil((first.getUTCDay() + last.getUTCDate()) / 7) * 7
  return Array.from({ length: count }, (_, i) =>
    key(Date.UTC(year, month - 1, 1 - first.getUTCDay() + i)),
  )
}

export function shiftMonth(day: string, offset: number) {
  const [year, month, date] = day.split('-').map(Number)
  const lastDate = new Date(Date.UTC(year, month + offset, 0)).getUTCDate()
  return key(Date.UTC(year, month - 1 + offset, Math.min(date, lastDate)))
}

export function revisionLabel(event: CalendarEvent & Revision) {
  const { notice, fromVersionId, toVersionId } = event
  const from = notice.versions?.find((v) => v.id === fromVersionId)
  const to = notice.versions?.find((v) => v.id === toVersionId)
  const before = fromVersionId ? from?.officialRevision : notice.previousRevision
  const after = toVersionId ? to?.officialRevision : notice.revision
  const versions = from && to && from.versionNumber !== to.versionNumber
    ? `V${from.versionNumber} → V${to.versionNumber}`
    : ''
  if (!before || !after) return versions
  if (before !== after) return `${before}차 → ${after}차`
  return `${before}차 내 변경` + (versions ? ' · ' + versions : '')
}

function revisions(notice: Notice) {
  const groups = new Map<string, CalendarEvent & Revision>()
  // The parent comparison survives even if the agent has not returned any changes yet.
  for (const row of notice.comparisons ?? []) {
    groups.set(row.changeId, {
      type: 'REVISION',
      id: JSON.stringify([notice.id, 'REVISION', row.changeId]),
      notice,
      at: row.detectedAt,
      comparisonStatus: row.comparisonStatus,
      fromVersionId: row.fromVersionId,
      toVersionId: row.toVersionId,
      changes: [],
    })
  }
  for (const change of notice.changes) {
    const id = change.changeId ?? change.toVersionId ?? change.id
    let group = groups.get(id)
    if (!group) {
      // Standalone demo changes do not have a parent comparison.
      group = {
        type: 'REVISION',
        id: JSON.stringify([notice.id, 'REVISION', id]),
        notice,
        at: change.detectedAt,
        comparisonStatus: notice.comparisonStatus ?? 'READY',
        fromVersionId: change.fromVersionId,
        toVersionId: change.toVersionId,
        changes: [],
      }
      groups.set(id, group)
    }
    if (!group.changes.some((row) => row.id === change.id)) group.changes.push(change)
  }
  return groups.values()
}

function deadlines(notice: Notice) {
  const groups = new Map<number | string, CalendarEvent & Deadline>()
  function add(at: string | null | undefined, label: string) {
    if (!at) return
    const time = timestamp(at)
    if (!Number.isFinite(time)) return
    // A date without a time does not establish a midnight deadline.
    const instant = at.length === 10 ? at : time
    const existing = groups.get(instant)
    if (existing) {
      if (!existing.labels.includes(label)) existing.labels.push(label)
      return
    }
    groups.set(instant, {
      id: JSON.stringify([notice.id, 'DEADLINE', instant]),
      type: 'DEADLINE',
      notice,
      at,
      labels: [label],
    })
  }
  add(notice.deadline, '입찰서 제출')
  for (const item of notice.items) add(item.requirement?.dueAt, item.title)
  return groups.values()
}

export function buildCalendar(notices: Notice[]) {
  const byDay = new Map<string, CalendarEvent[]>()
  let supplementCount = 0
  let checkCount = 0
  function add(event: CalendarEvent) {
    const day = kstDay(event.at)
    if (!day) return
    const rows = byDay.get(day) ?? []
    rows.push(event)
    byDay.set(day, rows)
  }

  const current = new Map(notices.filter((n) => !n.historical).map((n) => [n.id, n]))
  for (const notice of current.values()) {
    for (const event of revisions(notice)) add(event)
    for (const event of deadlines(notice)) add(event)

    const pending = new Map(tasksFor([notice]).map(({ item }) => [item.id, item]))
    const items = [...pending.values()].filter((item) => item.status !== 'CHECK')
    supplementCount += items.length
    checkCount += pending.size - items.length
    // Undated findings remain in the pending counts without creating a fictional event.
    if (items.length && notice.reviewCompletedAt) {
      add({
        id: JSON.stringify([notice.id, 'SUPPLEMENT', notice.reviewResultId ?? notice.reviewCompletedAt]),
        type: 'SUPPLEMENT',
        notice,
        at: notice.reviewCompletedAt,
        items,
      })
    }
  }
  for (const rows of byDay.values()) rows.sort((a, b) => timestamp(a.at) - timestamp(b.at))
  return { byDay, supplementCount, checkCount }
}
