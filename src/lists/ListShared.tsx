import {
  ArrowRight,
  CalendarClock,
  ChevronDown,
  Inbox,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { dateText } from '../data'
import type { Notice } from '../model'
import { dueState } from './listModel'
import type { Tone } from './listModel'
import styles from './Lists.module.css'

export interface FilterOption {
  value: string
  label: string
  count: number
}
export interface SortOption {
  value: string
  label: string
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: Tone }) {
  return <span className={`${styles.badge} ${styles[tone]}`}>{children}</span>
}

export function Summary({
  icon: Icon,
  label,
  value,
  detail,
  tone = 'purple',
}: {
  icon: LucideIcon
  label: string
  value: number
  detail: string
  tone?: Tone
}) {
  return (
    <div className={styles.summaryCard}>
      <span className={`${styles.summaryIcon} ${styles[tone]}`}>
        <Icon size={20} aria-hidden="true" />
      </span>
      <div className={styles.summaryCopy}>
        <span className={styles.summaryLabel}>{label}</span>
        <strong className={styles.summaryValue}>
          {value}
          <span>건</span>
        </strong>
        <span className={styles.summaryDetail}>{detail}</span>
      </div>
    </div>
  )
}

export function ListToolbar({
  filters,
  filter,
  onFilter,
  query,
  onQuery,
  placeholder,
  sort,
  onSort,
  sorts,
}: {
  filters: FilterOption[]
  filter: string
  onFilter: (filter: string) => void
  query: string
  onQuery: (query: string) => void
  placeholder: string
  sort: string
  onSort: (sort: string) => void
  sorts: SortOption[]
}) {
  return (
    <div className={styles.toolbar}>
      <div className={styles.filters} role="group" aria-label="목록 필터">
        {filters.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={filter === option.value}
            className={`${styles.filter} ${filter === option.value ? styles.selected : ''}`}
            onClick={() => onFilter(option.value)}
          >
            {option.label}
            <span>{option.count}</span>
          </button>
        ))}
      </div>
      <div className={styles.tools}>
        <label className={styles.search}>
          <Search size={17} aria-hidden="true" />
          <span className={styles.srOnly}>목록 검색</span>
          <input
            type="search"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder={placeholder}
          />
        </label>
        <label className={styles.sort}>
          <SlidersHorizontal size={15} aria-hidden="true" />
          <span className={styles.srOnly}>목록 정렬</span>
          <select value={sort} onChange={(event) => onSort(event.target.value)}>
            {sorts.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
      </div>
    </div>
  )
}

export function ListHeading({
  title,
  detail,
  action,
}: {
  title: string
  detail: string
  action?: ReactNode
}) {
  return (
    <div className={styles.listHeading}>
      <div>
        <h2>{title}</h2>
        <p>{detail}</p>
      </div>
      {action}
    </div>
  )
}

export function ResultCount({
  count,
  total,
  query,
  filtered,
  onReset,
}: {
  count: number
  total: number
  query: string
  filtered: boolean
  onReset: () => void
}) {
  return (
    <div className={styles.resultBar}>
      <p role="status" aria-live="polite">
        <strong>{count}</strong>건 {count !== total && <span>/ 전체 {total}건</span>}
        {query.trim() && <span> · “{query.trim()}” 검색 결과</span>}
      </p>
      {filtered && (
        <button type="button" className={styles.reset} onClick={onReset}>
          <X size={13} aria-hidden="true" />
          필터 초기화
        </button>
      )}
    </div>
  )
}

export function EmptyState({
  title,
  description,
  onReset,
  action,
}: {
  title: string
  description: string
  onReset?: () => void
  action?: ReactNode
}) {
  return (
    <div className={styles.empty}>
      <span className={styles.emptyIcon}>
        <Inbox size={28} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {onReset && (
        <button type="button" className={styles.secondaryButton} onClick={onReset}>
          전체 목록 보기
        </button>
      )}
      {action}
    </div>
  )
}

export function Deadline({ notice, now }: { notice: Notice; now: string }) {
  const due = dueState(notice, now)
  return (
    <div className={styles.deadline}>
      <Badge tone={due.tone}>{due.text}</Badge>
      <span>
        <CalendarClock size={13} aria-hidden="true" />
        {dateText(notice.deadline)}
      </span>
    </div>
  )
}

export function DetailButton({
  onClick,
  children,
  label,
}: {
  onClick: () => void
  children: ReactNode
  label?: string
}) {
  return (
    <button type="button" className={styles.detailButton} onClick={onClick} aria-label={label}>
      <span>{children}</span>
      <ArrowRight size={15} aria-hidden="true" />
    </button>
  )
}
