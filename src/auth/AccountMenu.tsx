import { useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { CircleUserRound, X } from 'lucide-react'
import { createAccounts, sample } from './accounts'
import styles from './AccountMenu.module.css'

export default function AccountMenu({ onSessionChange }: { onSessionChange: () => void }) {
  const [authenticate] = useState(createAccounts)
  const [session, setSession] = useState('')
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const address = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  const title = session ? '내 계정' : signup ? '회원가입' : '로그인'

  function reset(nextSignup = false) {
    pending.current?.abort()
    pending.current = null
    setBusy(false)
    setError('')
    setMessage('')
    setSignup(nextSignup)
    if (password.current) password.current.value = ''
    if (dialog.current?.open) address.current?.focus()
  }

  function close() {
    dialog.current?.close()
    if (address.current) address.current.value = ''
    reset()
  }

  function changeSession(email: string) {
    close()
    setSession(email)
    onSessionChange()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || !address.current || !password.current) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError('')
    setMessage('')
    let email: string
    try {
      email = await authenticate(
        signup ? 'signup' : 'login',
        address.current.value,
        password.current.value,
        request.signal,
      )
    } catch (reason) {
      if (!request.signal.aborted) {
        setError(
          reason instanceof Error && !(reason instanceof DOMException)
            ? reason.message
            : '비밀번호 검증에 실패했어요. 다시 시도해 주세요.',
        )
      }
      return
    } finally {
      if (pending.current === request) {
        pending.current = null
        setBusy(false)
      }
    }
    if (request.signal.aborted || !dialog.current?.open) return
    if (signup) {
      reset()
      setMessage('가입했어요. 방금 만든 데모 비밀번호로 로그인해 주세요.')
      password.current.focus()
    } else {
      changeSession(email)
    }
  }

  return (
    <>
      <button
        type="button"
        className="bp-account"
        aria-label={session ? '내 계정' : '로그인'}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <b aria-hidden="true">
          {session ? session[0].toUpperCase() : <CircleUserRound className={styles.icon} size={22} />}
        </b>
        <span>{session ? '내 계정' : '로그인'}</span>
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className={styles.modal}
          aria-labelledby="account-title"
          aria-describedby="account-info"
          onCancel={(event) => {
            event.preventDefault()
            close()
          }}
        >
          <div className={styles.heading}>
            <h2 id="account-title">{title}</h2>
            <span>데모</span>
            <button type="button" aria-label="닫기" onClick={close}>
              <X size={20} />
            </button>
          </div>
          <p id="account-info" className={styles.info}>
            {session
              ? '로그아웃하면 작업 내용이 초기화돼요.'
              : '실제 개인정보나 비밀번호는 사용하지 마세요. 로그인하면 작업 내용이 초기화돼요.'}{' '}
            새로고침하면 가입한 계정과 작업 내용이 사라져요.
          </p>
          {session ? (
            <>
              <p className={styles.identity}>{session}</p>
              <button className={styles.primary} onClick={() => changeSession('')}>
                로그아웃
              </button>
            </>
          ) : (
            <form noValidate autoComplete="off" onSubmit={submit}>
              <label>
                예시 이메일 (@example.com 전용)
                <input
                  ref={address}
                  type="email"
                  required
                  readOnly={busy}
                  maxLength={76}
                  placeholder="team@example.com"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <label>
                데모 비밀번호
                <input
                  ref={password}
                  type="password"
                  required
                  readOnly={busy}
                  maxLength={128}
                  placeholder="8~128자"
                  autoComplete="new-password"
                />
              </label>
              {error && (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              )}
              {message && (
                <p className={styles.success} role="status">
                  {message}
                </p>
              )}
              <button className={styles.primary} type="submit" disabled={busy}>
                {busy ? '확인 중…' : title}
              </button>
              {!signup && (
                <button
                  className={styles.sample}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    reset()
                    if (address.current) address.current.value = sample.email
                    if (password.current) password.current.value = sample.password
                    setMessage('예시 계정을 입력했어요. 로그인을 눌러 주세요.')
                  }}
                >
                  예시 계정 자동 입력
                </button>
              )}
              <button
                className={styles.switchMode}
                type="button"
                disabled={busy}
                onClick={() => reset(!signup)}
              >
                {signup ? '로그인으로 돌아가기' : '회원가입'}
              </button>
            </form>
          )}
        </dialog>,
        document.body,
      )}
    </>
  )
}
