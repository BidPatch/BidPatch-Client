import { kstTime, type CalendarEvent } from './calendarModel'
import s from './Dashboard.module.css'

const labels = { REVISION: '정정', SUPPLEMENT: '보완', DEADLINE: '마감' }
const dateLabel = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'full' })

type Props = {
  day: string
  today: boolean
  selected: boolean
  outside: boolean
  events: CalendarEvent[]
  select: (day: string, showDetails: boolean) => void
}

export default function CalendarDay({ day, today, selected, outside, events, select }: Props) {
  const description = events.map((event) => labels[event.type] + ' ' + event.notice.title)
  return (
    <button
      type="button"
      className={s.day}
      data-outside={outside || undefined}
      aria-pressed={selected}
      aria-current={today ? 'date' : undefined}
      aria-controls="day-details"
      aria-label={[dateLabel.format(new Date(day)), '일정 ' + events.length + '건', ...description].join(', ')}
      tabIndex={selected ? 0 : -1}
      onClick={() => select(day, true)}
    >
      <span className={s.date}>{Number(day.slice(-2))}</span>
      {events.slice(0, 3).map((event) => {
        const time = event.type === 'DEADLINE' && kstTime(event.at)
        return (
          <span className={s.chip} data-kind={event.type} key={event.id}
            title={[labels[event.type], time, event.notice.title].filter(Boolean).join(' · ')}>
            <b>{labels[event.type]}{time && <time dateTime={event.at}> {time}</time>}</b>
            <span className={s.chipText}>{event.notice.title}</span>
            {event.type === 'SUPPLEMENT' && event.items.length > 1 && <small>{event.items.length}건</small>}
          </span>
        )
      })}
      {events.length > 3 && <span className={s.more}>+{events.length - 3}건 <span>더보기</span></span>}
    </button>
  )
}
