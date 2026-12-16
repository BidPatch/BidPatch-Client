import { ArrowUpRight, ChevronDown, FilePlus2 } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { parseNoticeNumber } from '../api/noticeRegistration'
import type { NoticeRegistration } from '../api/useNoticeRegistration'
import type { Go, Notice, Route } from '../model'
import ImportResults from './ImportResults'
import list from './Lists.module.css'
import styles from './Registration.module.css'

interface Props {
  registration?: NoticeRegistration
  notices: Notice[]
  go: Go
  route: Route
}

function NumberGuide() {
  return (
    <ol className={styles.steps}>
      <li>
        <span aria-hidden="true">01</span>
        <h3>
          <a href="https://www.g2b.go.kr/" target="_blank" rel="noopener noreferrer">
            나라장터 열기 <ArrowUpRight size={15} aria-hidden="true" />
            <span className={list.srOnly}>(새 탭)</span>
          </a>
        </h3>
        <p>입찰 → 입찰공고 → 입찰공고목록으로 이동하세요.</p>
      </li>
      <li>
        <span aria-hidden="true">02</span>
        <h3>공고명으로 검색</h3>
        <p>검색유형을 ‘입찰공고’로 설정하고 사업명을 검색하세요. 기관을 확인한 뒤 공고명을 누르세요.</p>
      </li>
      <li>
        <span aria-hidden="true">03</span>
        <h3>입찰공고번호 복사</h3>
        <p>상세 화면에서 입찰공고번호를 복사하세요. 기관의 참조번호와 구분하세요.</p>
        <div className={styles.example}>
          시연 예시 <b>R99BK00000001</b><span>-001</span>
        </div>
      </li>
    </ol>
  )
}

function NumberForm({ registration, inputRef }: {
  registration: NoticeRegistration
  inputRef: RefObject<HTMLInputElement | null>
}) {
  const { input, setInput, pending, locked, submit, suggestedNumber } = registration
  const [invalid, setInvalid] = useState(false)
  const candidate = parseNoticeNumber(input)
  const blocked = pending || locked
  const disableSubmit = blocked || registration.listError
  function update(value: string) {
    setInvalid(false)
    setInput(value)
  }

  return (
    <form
      noValidate
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault()
        if (disableSubmit) return
        if (!candidate) {
          setInvalid(true)
          inputRef.current?.focus()
          return
        }
        setInvalid(false)
        submit()
      }}
    >
      <label htmlFor="notice-number">입찰공고번호</label>
      {suggestedNumber && (
        <div className={styles.samples} role="status">
          {blocked ? (
            <span>진행 중인 등록을 확인한 후 {suggestedNumber} 번호로 바꿀 수 있어요.</span>
          ) : (
            <button
              type="button"
              onClick={() => {
                update(suggestedNumber)
                inputRef.current?.focus()
              }}
            >
              {suggestedNumber} 번호로 바꾸기
            </button>
          )}
        </div>
      )}
      {import.meta.env.VITE_EXAMPLE_API === 'true' && (
        <div className={styles.samples}>
          <strong>예제 공고 전용</strong>
          시연 계정에서는 아래 두 번호만 등록할 수 있어요.
          {['R99BK00000001', 'R99BK00000002'].map((number) => (
            <button
              type="button"
              key={number}
              disabled={blocked}
              onClick={() => {
                update(number)
                inputRef.current?.focus()
              }}
            >
              {number}
            </button>
          ))}
        </div>
      )}
      <div className={styles.entry}>
        <input
          id="notice-number"
          ref={inputRef}
          placeholder="입찰공고번호 한 건 입력"
          autoComplete="off"
          spellCheck={false}
          required
          readOnly={blocked}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'notice-number-error notice-number-hint' : 'notice-number-hint'}
          value={input}
          onChange={(event) => update(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing)) event.preventDefault()
          }}
          onPaste={(event) => {
            // Single-line inputs silently concatenate lines. Keep the separator for validation.
            const text = event.clipboardData.getData('text/plain')
            if (blocked || !/[\r\n]/.test(text)) return
            event.preventDefault()
            const field = event.currentTarget
            field.setRangeText(text.replace(/[\r\n]+/g, ' '), field.selectionStart ?? 0, field.selectionEnd ?? 0, 'end')
            update(field.value)
          }}
        />
        <button
          type="submit"
          className={list.primaryButton}
          disabled={disableSubmit}
          onClick={(event) => { if (event.detail > 1) event.preventDefault() }}
        >
          등록하기
        </button>
      </div>
      {invalid && <p role="alert" id="notice-number-error">입찰공고번호 한 건을 입력해 주세요.</p>}
      <p id="notice-number-hint">차수까지 붙여 넣어도 됩니다. 최신 차수를 자동으로 확인합니다.</p>
      {candidate?.officialRevision && (
        <p className={styles.parsed} role="status">
          공고번호 <b>{candidate.noticeNumber}</b> · 입력한 차수 <b>{candidate.officialRevision}</b>
        </p>
      )}
    </form>
  )
}

export default function NoticeRegistrationPanel({ registration, notices, go, route }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  // Only use job and list state on entry. Editing or completing a job must not fold the form.
  const [choice, setChoice] = useState(() => ({
    route,
    expanded: route.filter === 'import' || !notices.length ||
      !!(registration?.locked || registration?.result || registration?.message),
  }))
  const expanded = choice.route === route ? choice.expanded : route.filter === 'import' || !notices.length

  useEffect(() => {
    if (route.filter !== 'import') return
    const frame = requestAnimationFrame(() => {
      const target = inputRef.current ?? toggleRef.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [route])

  return (
    <section
      className={styles.panel}
      id="notice-registration"
      aria-labelledby="notice-registration-title"
      onKeyDown={(event) => {
        if (!expanded || event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return
        event.preventDefault()
        setChoice({ route, expanded: false })
        toggleRef.current?.focus({ preventScroll: true })
      }}
    >
      <h2 className={styles.heading} id="notice-registration-title">
        <button
          ref={toggleRef}
          type="button"
          className={styles.toggle}
          aria-expanded={expanded}
          aria-controls="notice-registration-content"
          onClick={() => setChoice({ route, expanded: !expanded })}
        >
          <FilePlus2 size={21} aria-hidden="true" />
          <span>{registration?.readOnly ? '공고 등록 결과' : '나라장터 공고번호로 등록'}</span>
          <span className={styles.indicator} aria-hidden="true">
            <span>{expanded ? '접기' : '펼치기'}</span>
            <ChevronDown size={19} />
          </span>
        </button>
      </h2>
      <div id="notice-registration-content" className={styles.content} hidden={!expanded}>
        {!registration?.readOnly && <NumberGuide />}
        {!registration ? (
          <p>읽기 전용 예시입니다. 실제 공고는 등록되지 않아요.</p>
        ) : registration.readOnly ? (
          <button type="button" className={list.secondaryButton} onClick={() => go({ page: 'notices', filter: 'import' })}>
            다른 공고 등록
          </button>
        ) : (
          <NumberForm registration={registration} inputRef={inputRef} />
        )}
        <ImportResults
          notices={notices}
          go={go}
          registration={registration}
          onEdit={() => {
            inputRef.current?.focus()
            inputRef.current?.select()
          }}
        />
      </div>
    </section>
  )
}
