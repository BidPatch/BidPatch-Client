import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CircleUserRound, X } from 'lucide-react'
import { api } from '../api/client'
import type { Session } from '../api/types'
import { createAccounts, sample } from './accounts'
import {
  afterVerificationError,
  formatCountdown,
  isVerificationCode,
  keepVerification,
  normalizeEmail,
  verificationErrorText,
  type Verification,
} from './emailVerification'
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
  const [verification, setVerification] = useState<Verification>({ phase: 'idle' })
  const [verifying, setVerifying] = useState(false)
  const [verifyNotice, setVerifyNotice] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const name = useRef<HTMLInputElement>(null)
  const email = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const code = useRef<HTMLInputElement>(null)
  const title = signup ? '회원가입' : '로그인'
  const locked = busy || verifying
  const sentPhase = verification.phase === 'sent'

  useEffect(() => {
    document.title = title + ' · BidPatch'
  }, [title])

  useEffect(() => {
    if (!sentPhase) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [sentPhase])

  function changeMode(nextSignup: boolean, success = '') {
    setSignup(nextSignup)
    setError('')
    setNotice(success)
    setVerification({ phase: 'idle' })
    setVerifyNotice('')
    if (password.current) password.current.value = ''
    if (!nextSignup) (success ? password : email).current?.focus()
  }

  async function sendCode() {
    const address = email.current?.value.trim() ?? ''
    if (locked) return
    if (!address || !email.current?.checkValidity()) {
      setError('인증코드를 받을 이메일을 확인해 주세요.')
      email.current?.focus()
      return
    }
    setError('')
    setVerifyNotice('')
    setVerifying(true)
    try {
      const sent = await api.requestEmailVerification(address)
      setNow(Date.now())
      setVerification({
        phase: 'sent',
        email: normalizeEmail(sent.email),
        expiresAt: Date.parse(sent.expiresAt),
        resendAt: Date.parse(sent.resendAvailableAt),
      })
      setVerifyNotice('인증코드를 보냈어요. 메일함을 확인해 주세요.')
      if (code.current) code.current.value = ''
      requestAnimationFrame(() => code.current?.focus())
    } catch (reason) {
      setError(verificationErrorText(reason))
    } finally {
      setVerifying(false)
    }
  }

  async function confirmCode() {
    if (locked || verification.phase !== 'sent') return
    const value = code.current?.value.trim() ?? ''
    if (!isVerificationCode(value)) {
      setError('메일로 받은 6자리 숫자를 입력해 주세요.')
      code.current?.focus()
      return
    }
    setError('')
    setVerifyNotice('')
    setVerifying(true)
    try {
      const verified = await api.verifyEmailCode(verification.email, value)
      setVerification({ phase: 'verified', email: normalizeEmail(verified.email), token: verified.verificationToken })
      requestAnimationFrame(() => password.current?.focus())
    } catch (reason) {
      setVerification((current) => afterVerificationError(current, reason))
      setError(verificationErrorText(reason))
      code.current?.select()
    } finally {
      setVerifying(false)
    }
  }

  function codeKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    void confirmCode()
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
        if (verification.phase !== 'verified' || verification.email !== normalizeEmail(address)) {
          setError('이메일 인증을 완료해 주세요.')
          ;(verification.phase === 'sent' ? code : email).current?.focus()
          return
        }
        const length = [...secret].length
        if (length < 8 || length > 128) {
          setError('비밀번호를 8자 이상 128자 이하로 입력해 주세요.')
          password.current.focus()
          return
        }
        await api.signup(displayName, address, secret, verification.token)
        changeMode(false, '가입했어요. 방금 만든 비밀번호로 로그인해 주세요.')
      } else {
        onLogin(await api.login(address, secret))
      }
    } catch (reason) {
      if (signup) setVerification((current) => afterVerificationError(current, reason))
      setError(reason instanceof Error ? reason.message : '잠시 후 다시 시도해 주세요.')
    } finally {
      setBusy(false)
    }
  }

  const resendWait = verification.phase === 'sent' ? verification.resendAt - now : 0
  const codeExpired = verification.phase === 'sent' && verification.expiresAt <= now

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
          {signup ? (
            <>
              <label htmlFor="signup-email">이메일</label>
              <div className={styles.row}>
                <input
                  id="signup-email"
                  ref={email}
                  type="email"
                  name="email"
                  autoComplete="username"
                  spellCheck={false}
                  required
                  readOnly={locked}
                  onChange={(event) => {
                    const next = keepVerification(verification, event.currentTarget.value)
                    if (next !== verification) {
                      setVerification(next)
                      setVerifyNotice('')
                    }
                  }}
                />
                {verification.phase !== 'verified' && (
                  <button
                    className={styles.inlineAction}
                    type="button"
                    disabled={locked || resendWait > 0}
                    onClick={() => void sendCode()}
                  >
                    {verification.phase === 'idle'
                      ? '인증코드 받기'
                      : resendWait > 0
                        ? `재발송 ${Math.ceil(resendWait / 1000)}초`
                        : '재발송'}
                  </button>
                )}
              </div>
              {verification.phase === 'sent' && (
                <>
                  <label htmlFor="signup-code">인증코드</label>
                  <div className={styles.row}>
                    <input
                      id="signup-code"
                      ref={code}
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      placeholder="6자리 숫자"
                      aria-describedby="signup-code-guide"
                      readOnly={locked}
                      onKeyDown={codeKeyDown}
                    />
                    <button
                      className={styles.inlineAction}
                      type="button"
                      disabled={locked || codeExpired}
                      onClick={() => void confirmCode()}
                    >
                      확인
                    </button>
                  </div>
                  <small id="signup-code-guide" aria-live="polite">
                    {codeExpired
                      ? '인증코드가 만료되었습니다. 인증코드를 다시 받아 주세요.'
                      : `${verifyNotice ? verifyNotice + ' ' : ''}남은 시간 ${formatCountdown(verification.expiresAt - now)}`}
                  </small>
                </>
              )}
              {verification.phase === 'verified' && (
                <small className={styles.verified} aria-live="polite">
                  이메일 인증 완료
                </small>
              )}
            </>
          ) : (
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
          )}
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
          <button className={styles.primary} type="submit" disabled={locked}>
            {busy ? '확인 중…' : title}
          </button>
          {!exampleAccount && (
            <button
              className={styles.switchMode}
              type="button"
              disabled={locked}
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
  onEmailNotificationsChange?: (enabled: boolean) => Promise<void>
}

export default function AccountMenu({
  onSessionChange,
  session: serverSession,
  onEmailNotificationsChange,
}: AccountMenuProps) {
  const [authenticate] = useState(createAccounts)
  const [demoEmail, setDemoEmail] = useState('')
  const user = serverSession?.user
  const signedIn = Boolean(user || demoEmail)
  const identity: string = user?.name || user?.email || demoEmail
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [savingPreference, setSavingPreference] = useState(false)
  const [preferenceError, setPreferenceError] = useState('')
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

  async function changeEmailNotifications(enabled: boolean) {
    if (!onEmailNotificationsChange || savingPreference) return
    setSavingPreference(true)
    setPreferenceError('')
    try {
      await onEmailNotificationsChange(enabled)
    } catch (reason) {
      setPreferenceError(
        reason instanceof Error && reason.message ? reason.message : '설정을 저장하지 못했어요. 다시 시도해 주세요.',
      )
    } finally {
      setSavingPreference(false)
    }
  }

  function close() {
    setPreferenceError('')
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
              {user && onEmailNotificationsChange && (
                <div className={styles.preference}>
                  <label className={styles.toggle}>
                    <input
                      type="checkbox"
                      checked={Boolean(user.emailVerifiedAt) && user.emailNotificationsEnabled !== false}
                      disabled={savingPreference || !user.emailVerifiedAt}
                      aria-describedby="email-notifications-guide"
                      onChange={(event) => void changeEmailNotifications(event.currentTarget.checked)}
                    />
                    이메일 알림 받기
                  </label>
                  <small id="email-notifications-guide">
                    {user.emailVerifiedAt
                      ? '정정 반영과 마감 안내를 메일로도 받아요. 정정 후 보완 안내 메일은 알림에서 건별로 승인하면 본인에게만 발송돼요.'
                      : '이메일 인증을 마친 계정만 메일 알림을 받을 수 있어요.'}
                  </small>
                  {preferenceError && (
                    <p className={styles.error} role="alert">
                      {preferenceError}
                    </p>
                  )}
                </div>
              )}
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
