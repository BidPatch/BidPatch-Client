import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { CircleUserRound, X } from 'lucide-react'
import { api } from '../api/client'
import type { Session } from '../api/types'
import { createAccounts, sample } from './accounts'
import styles from './AccountMenu.module.css'

const exampleAccount = import.meta.env.VITE_EXAMPLE_API === 'true'
  ? { email: 'demo@bidpatch.example', password: 'BidPatchDemo123!' }
  : null

interface LoginGateProps {
  onLogin: (session: Session) => void
  message?: string
}

export function LoginGate({ onLogin, message }: LoginGateProps) {
  const [signup, setSignup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(message)
  const name = useRef<HTMLInputElement>(null)
  const email = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const title = signup ? '회원가입' : '로그인'

  useEffect(() => {
    document.title = title + ' · BidPatch'
  }, [title])

  function changeMode(nextSignup: boolean, success = '') {
    setSignup(nextSignup)
    setError('')
    setNotice(success)
    if (password.current) password.current.value = ''
    if (!nextSignup) (success ? password : email).current?.focus()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!email.current || !password.current) return
    void authenticate(email.current.value.trim(), password.current.value)
  }

  async function authenticate(address: string, secret: string) {
    if (busy || !password.current) return
    const displayName = name.current?.value.trim()
    setNotice('')
    setError('')
    setBusy(true)
    try {
      if (signup) {
        if (!displayName) {
          setError('이름을 입력해 주세요.')
          name.current?.focus()
          return
        }
        const length = [...secret].length
        if (length < 8 || length > 128) {
          setError('비밀번호를 8자 이상 128자 이하로 입력해 주세요.')
          password.current.focus()
          return
        }
        await api.signup(displayName, address, secret)
        changeMode(false, '가입했어요. 방금 만든 비밀번호로 로그인해 주세요.')
      } else {
        onLogin(await api.login(address, secret))
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '잠시 후 다시 시도해 주세요.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className={styles.gate}>
      <section className={`${styles.modal} ${styles.card}`} aria-labelledby="login-title">
        <div className={styles.brand}>
          <img src="./mark.svg" alt="" width="33" height="33" />
          BidPatch
        </div>
        <h1 id="login-title">{title}</h1>
        {exampleAccount && (
          <div className={`${styles.info} ${styles.identity}`}>
            <div className={styles.heading}><span>예제 공고 전용</span></div>
            <p>실제 계정 대신 아래 시연 계정을 사용해 주세요.</p>
            <p>이메일 {exampleAccount.email}</p>
            <p>비밀번호 {exampleAccount.password}</p>
            <button
              className={styles.sample}
              type="button"
              disabled={busy}
              onClick={() => void authenticate(exampleAccount.email, exampleAccount.password)}
            >
              시연 계정으로 시작하기
            </button>
          </div>
        )}
        {notice && (
          <p className={styles.success} role="status">
            {notice}
          </p>
        )}
        <form onSubmit={submit} aria-busy={busy}>
          {signup && (
            <label>
              이름
              <input ref={name} name="name" autoComplete="name" required readOnly={busy} autoFocus />
            </label>
          )}
          <label>
            이메일
            <input
              ref={email}
              type="email"
              name="email"
              autoComplete="username"
              spellCheck={false}
              required
              readOnly={busy}
            />
          </label>
          <label>
            비밀번호
            <input
              ref={password}
              type="password"
              name="password"
              autoComplete={signup ? 'new-password' : 'current-password'}
              aria-describedby={signup ? 'signup-password-guide' : undefined}
              required
              readOnly={busy}
            />
          </label>
          {signup && <small id="signup-password-guide">비밀번호는 8자 이상 128자 이하로 입력해 주세요.</small>}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <button className={styles.primary} type="submit" disabled={busy}>
            {busy ? '확인 중…' : title}
          </button>
          {!exampleAccount && (
            <button
              className={styles.switchMode}
              type="button"
              disabled={busy}
              onClick={() => changeMode(!signup)}
            >
              {signup ? '로그인으로 돌아가기' : '회원가입'}
            </button>
          )}
        </form>
      </section>
    </main>
  )
}

interface AccountMenuProps {
  onSessionChange: () => void
  session?: Session
}

export default function AccountMenu({ onSessionChange, session: serverSession }: AccountMenuProps) {
  const [authenticate] = useState(createAccounts)
  const [demoEmail, setDemoEmail] = useState('')
  const user = serverSession?.user
  const signedIn = Boolean(user || demoEmail)
  const identity: string = user?.name || user?.email || demoEmail
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const address = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  const title = signedIn ? '내 계정' : signup ? '회원가입' : '로그인'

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
    if (!user) setDemoEmail(email)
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
        aria-label={signedIn ? '내 계정' : '로그인'}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <b aria-hidden="true">
          {identity ? (
            Array.from(identity)[0].toUpperCase()
          ) : (
            <CircleUserRound className={styles.icon} size={22} />
          )}
        </b>
        <span>{signedIn ? '내 계정' : '로그인'}</span>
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
            {!user && <span>데모</span>}
            <button type="button" aria-label="닫기" onClick={close}>
              <X size={20} />
            </button>
          </div>
          {user ? (
            <p id="account-info" className={styles.info}>
              {user.name}
            </p>
          ) : (
            <p id="account-info" className={styles.info}>
              {demoEmail
                ? '로그아웃하면 작업 내용이 초기화돼요.'
                : '실제 개인정보나 비밀번호는 사용하지 마세요. 로그인하면 작업 내용이 초기화돼요.'}{' '}
              새로고침하면 가입한 계정과 작업 내용이 사라져요.
            </p>
          )}
          {signedIn ? (
            <>
              <p className={styles.identity}>{user?.email ?? demoEmail}</p>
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
