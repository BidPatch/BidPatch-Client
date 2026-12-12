import assert from 'node:assert/strict'
import test from 'node:test'
import { createAccounts, sample } from '../src/auth/accounts.ts'

test('예시 계정 로그인과 예약 주소 중복 가입 방지', async () => {
  const auth = createAccounts()
  await assert.rejects(auth('signup', sample.email, sample.password), /이미 가입/)
  assert.equal(await auth('login', sample.email, sample.password), sample.email)
  await assert.rejects(auth('login', sample.email, 'wrong-pass'), /맞지 않아요/)
})

test('예시 주소와 비밀번호 제한', async () => {
  const auth = createAccounts()
  for (const email of ['@example.com', 'a@example.org', 'a@example.com.net', 'a..b@example.com']) {
    await assert.rejects(auth('signup', email, sample.password), /@example.com/)
  }
  for (const password of ['short', '        ', 'a'.repeat(129)]) {
    await assert.rejects(auth('signup', 'team@example.com', password), /8~128/)
  }
})

test('가입, 중복 차단, 재로그인 및 새 인스턴스 초기화', async () => {
  const auth = createAccounts()
  const email = 'team@example.com'
  const password = 'demo-only'
  await auth('signup', ' Team@EXAMPLE.com ', password)
  await assert.rejects(auth('signup', email, sample.password), /이미 가입/)
  await assert.rejects(auth('login', email, sample.password), /맞지 않아요/)
  assert.equal(await auth('login', email, password), email)
  await assert.rejects(createAccounts()('login', email, password), /맞지 않아요/)
})

test('가입 중 창을 닫으면 계정을 만들지 않음', async () => {
  const auth = createAccounts()
  const controller = new AbortController()
  const pending = auth('signup', 'cancel@example.com', sample.password, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(auth('login', 'cancel@example.com', sample.password), /맞지 않아요/)
})
