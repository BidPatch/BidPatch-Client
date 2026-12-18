import { useMemo, useRef } from 'react'
import type { ViewProps } from '../model'
import { buildCalendar, kstDay } from './calendarModel'
import DayDetailPanel from './DayDetailPanel'
import MonthlyCalendar from './MonthlyCalendar'
import PendingTaskBar from './PendingTaskBar'
import s from './Dashboard.module.css'

export default function Dashboard({ notices, now, go, route }: ViewProps) {
  const today = kstDay(now)
  const selected = route.calendarDay ?? today
  const calendar = useMemo(() => buildCalendar(notices), [notices])
  const panel = useRef<HTMLElement>(null)
  const unavailable = [...new Set(notices.flatMap((n) => n.unavailable ?? []))]
  const limited = unavailable.length > 0 || notices.some((n) => n.phase === 'FAILED')

  function select(day: string, showDetails = false) {
    if (day !== selected) go({ page: 'home', calendarDay: day === today ? undefined : day })
    if (showDetails) {
      // The detail panel moves below the calendar on smaller displays.
      requestAnimationFrame(() => {
        const detail = panel.current
        if (!detail) return
        const bounds = detail.getBoundingClientRect()
        if (bounds.top > window.innerHeight * 0.55 || bounds.top < 0)
          detail.scrollIntoView({ block: 'start' })
      })
    }
  }

  return (
    <div className={s.home}>
      <PendingTaskBar
        notices={notices}
        now={now}
        supplementCount={calendar.supplementCount}
        checkCount={calendar.checkCount}
        unavailable={unavailable}
        go={go}
      />
      <div className={s.layout}>
        <MonthlyCalendar selected={selected} today={today} byDay={calendar.byDay} select={select} />
        <DayDetailPanel
          panelRef={panel}
          selected={selected}
          today={today}
          now={now}
          events={calendar.byDay.get(selected) ?? []}
          firstUse={!notices.length}
          limited={limited}
          go={go}
        />
      </div>
    </div>
  )
}
