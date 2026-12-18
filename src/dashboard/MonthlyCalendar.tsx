import { useRef, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { monthDays, shiftMonth, type CalendarEvent } from './calendarModel'
import CalendarDay from './CalendarDay'
import s from './Dashboard.module.css'

const weekdays = ['일', '월', '화', '수', '목', '금', '토']
const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

type Props = {
  today: string
  selected: string
  byDay: Map<string, CalendarEvent[]>
  select: (day: string, showDetails?: boolean) => void
}

export default function MonthlyCalendar({ today, selected, byDay, select }: Props) {
  const grid = useRef<HTMLDivElement>(null)
  const [year, month] = selected.split('-').map(Number)
  const days = monthDays(selected)

  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const offset = offsets[event.key]
    if (!offset) return
    event.preventDefault()
    const date = new Date(selected)
    date.setUTCDate(date.getUTCDate() + offset)
    select(date.toISOString().slice(0, 10))
    requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus())
  }

  return (
    <section className={s.month} aria-label="월간 공고 일정">
      <div className={s.toolbar}>
        <div className={s.navigation}>
          <h2 aria-live="polite">{year}년 {month}월</h2>
          <button aria-label="이전 달" onClick={() => select(shiftMonth(selected, -1))}>
            <ChevronLeft size={18} />
          </button>
          <button aria-label="다음 달" onClick={() => select(shiftMonth(selected, 1))}>
            <ChevronRight size={18} />
          </button>
          <button className={s.todayButton} onClick={() => select(today)}>오늘</button>
        </div>
        <div className={s.legend}>
          <span><i className={s.revision} />정정 발생</span>
          <span><i className={s.supplement} />보완 필요</span>
          <span><i className={s.deadline} />제출 마감</span>
        </div>
      </div>
      <div className={s.weekdays} aria-hidden="true">
        {weekdays.map((day) => <span key={day}>{day}</span>)}
      </div>
      <div className={s.grid} ref={grid} onKeyDown={move}>
        {days.map((day) => (
          <CalendarDay
            key={day}
            day={day}
            selected={day === selected}
            today={day === today}
            outside={!day.startsWith(selected.slice(0, 7))}
            events={byDay.get(day) ?? []}
            select={select}
          />
        ))}
      </div>
    </section>
  )
}
