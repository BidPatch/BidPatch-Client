import { ApiError } from '../api/client.ts'

export type Verification =
  | { phase: 'idle' }
  | { phase: 'sent'; email: string; expiresAt: number; resendAt: number }
  | { phase: 'verified'; email: string; token: string }

export const normalizeEmail = (value: string) => value.trim().toLowerCase()

export const isVerificationCode = (value: string) => /^\d{6}$/.test(value)

/** 남은 시간을 `m:ss`로 표시한다. 0 이하이면 `0:00`. */
export function formatCountdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** 인증코드 발송·확인 오류를 화면 문구로 바꾼다. */
export function verificationErrorText(reason: unknown) {
  if (!(reason instanceof Error)) return '잠시 후 다시 시도해 주세요.'
  if (reason instanceof ApiError) {
    if (reason.code === 'EMAIL_VERIFICATION_CODE_MISMATCH' && reason.remainingAttempts !== undefined) {
      return `${reason.message} 남은 입력 횟수 ${reason.remainingAttempts}회`
    }
    if (reason.status === 429 && reason.code === 'RATE_LIMIT_EXCEEDED' && reason.retryAfter) {
      return `요청이 많습니다. ${waitText(reason.retryAfter)} 후 다시 시도해 주세요.`
    }
  }
  return reason.message
}

function waitText(seconds: number) {
  if (seconds < 60) return `${seconds}초`
  const minutes = Math.ceil(seconds / 60)
  return minutes < 60 ? `${minutes}분` : `${Math.ceil(minutes / 60)}시간`
}

/** 인증을 마친(또는 코드를 보낸) 이메일과 입력값이 달라지면 인증 상태를 버린다. */
export function keepVerification(verification: Verification, email: string): Verification {
  if (verification.phase === 'idle') return verification
  return verification.email === normalizeEmail(email) ? verification : { phase: 'idle' }
}

/** 오류 응답 후 인증 상태를 갱신한다. 코드가 없어졌거나 토큰이 무효이면 처음부터 다시 받게 한다. */
export function afterVerificationError(verification: Verification, reason: unknown): Verification {
  if (!(reason instanceof ApiError)) return verification
  if (reason.code === 'EMAIL_VERIFICATION_EXPIRED' || reason.code === 'EMAIL_VERIFICATION_ATTEMPTS_EXCEEDED') {
    return verification.phase === 'sent' ? { ...verification, expiresAt: 0 } : verification
  }
  if (reason.code === 'EMAIL_VERIFICATION_REQUIRED') return { phase: 'idle' }
  return verification
}
