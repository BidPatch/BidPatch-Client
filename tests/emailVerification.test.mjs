import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../src/api/client.ts'
import {
  afterVerificationError,
  formatCountdown,
  isVerificationCode,
  keepVerification,
  verificationErrorText,
} from '../src/auth/emailVerification.ts'

const sent = { phase: 'sent', email: 'a@b.test', expiresAt: 1000, resendAt: 500 }

test('countdown formats minutes and seconds and stops at zero', () => {
  assert.equal(formatCountdown(600000), '10:00')
  assert.equal(formatCountdown(61001), '1:02')
  assert.equal(formatCountdown(999), '0:01')
  assert.equal(formatCountdown(-5), '0:00')
})

test('only six digits count as a verification code', () => {
  assert.ok(isVerificationCode('012345'))
  assert.ok(!isVerificationCode('12345'))
  assert.ok(!isVerificationCode('12345a'))
  assert.ok(!isVerificationCode(' 123456'))
})

test('editing the email to another address discards verification', () => {
  assert.equal(keepVerification(sent, ' A@B.test '), sent)
  assert.deepEqual(keepVerification(sent, 'c@b.test'), { phase: 'idle' })
  const verified = { phase: 'verified', email: 'a@b.test', token: 't' }
  assert.deepEqual(keepVerification(verified, 'a@b.tes'), { phase: 'idle' })
})

test('error text adds remaining attempts and wait time', () => {
  const mismatch = new ApiError(400, 'EMAIL_VERIFICATION_CODE_MISMATCH')
  mismatch.remainingAttempts = 2
  assert.equal(verificationErrorText(mismatch), '인증코드가 일치하지 않습니다. 남은 입력 횟수 2회')
  const limited = new ApiError(429, 'RATE_LIMIT_EXCEEDED')
  limited.retryAfter = 42
  assert.equal(verificationErrorText(limited), '요청이 많습니다. 42초 후 다시 시도해 주세요.')
  limited.retryAfter = 3000
  assert.match(verificationErrorText(limited), /50분 후/)
  limited.retryAfter = 80000
  assert.match(verificationErrorText(limited), /23시간 후/)
  assert.match(verificationErrorText(new ApiError(503, 'MAIL_DELIVERY_FAILED')), /인증 메일을 보내지 못했습니다/)
})

test('expired or exhausted codes end the countdown and invalid tokens restart verification', () => {
  assert.equal(afterVerificationError(sent, new ApiError(410, 'EMAIL_VERIFICATION_EXPIRED')).expiresAt, 0)
  assert.equal(afterVerificationError(sent, new ApiError(429, 'EMAIL_VERIFICATION_ATTEMPTS_EXCEEDED')).expiresAt, 0)
  const verified = { phase: 'verified', email: 'a@b.test', token: 't' }
  assert.deepEqual(afterVerificationError(verified, new ApiError(400, 'EMAIL_VERIFICATION_REQUIRED')), { phase: 'idle' })
  assert.equal(afterVerificationError(sent, new ApiError(400, 'EMAIL_VERIFICATION_CODE_MISMATCH')), sent)
})
