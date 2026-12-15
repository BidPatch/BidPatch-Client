import { problem } from './import-errors.mjs'

function readUser(user) {
  if (typeof user?.id !== 'string' || !user.id || typeof user.name !== 'string' || typeof user.email !== 'string') return null
  return { id: user.id, name: user.name, email: user.email }
}

function isToken(value) {
  return typeof value === 'string' && /^\S+$/u.test(value)
}

function readAccess(value) {
  if (!isToken(value?.accessToken) || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))) return null
  return { accessToken: value.accessToken, expiresAt: value.expiresAt }
}

export function createImportSession(api, now) {
  const legacySessionId = crypto.randomUUID()

  function currentSession(value) {
    const user = readUser(value?.user)
    const access = readAccess(value)
    const refreshToken = isToken(value?.refreshToken) ? value.refreshToken : null
    if (!user || !access || (!refreshToken && Date.parse(access.expiresAt) <= now())) return null
    return { user, ...access, refreshToken, sessionId: value.sessionId ?? legacySessionId }
  }

  async function signIn({ email, password }) {
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      return { error: problem('INVALID_LOGIN') }
    }
    const reply = await api.login(email.trim(), password)
    if (reply.error) return { error: reply.error }
    if (reply.status === 400 || reply.status === 401 || reply.status === 403) return { error: problem('LOGIN_REJECTED') }
    if (reply.status === 429 || reply.status >= 500) return { error: problem('SERVER_BUSY') }

    const access = readAccess(reply.data)
    const refreshToken = reply.data?.refreshToken
    if (!access || Date.parse(access.expiresAt) <= now() || !isToken(refreshToken)) {
      return { error: problem('INVALID_RESPONSE') }
    }

    const profile = await api.profile(access.accessToken)
    if (profile.error) return { error: profile.error }
    if (profile.status === 401 || profile.status === 403) return { error: problem('AUTH_REQUIRED') }
    if (profile.status === 429 || profile.status >= 500) return { error: problem('SERVER_BUSY') }
    const user = readUser(profile.data?.user)
    if (!user) return { error: problem('INVALID_RESPONSE') }

    const session = { user, ...access, refreshToken, sessionId: crypto.randomUUID() }
    return { session }
  }

  async function refresh(session) {
    if (!session.refreshToken) return { session: null }
    const reply = await api.refresh(session.refreshToken)
    if (reply.error) return { session, error: reply.error }
    if ([400, 401, 403].includes(reply.status)) return { session: null }
    if (reply.status === 429 || reply.status >= 500) return { session, error: problem('SERVER_BUSY') }
    const access = readAccess(reply.data)
    if (!access || Date.parse(access.expiresAt) <= now()) return { session, error: problem('INVALID_RESPONSE') }
    return { session: { ...session, ...access } }
  }

  async function withAccess(session, send) {
    if (Date.parse(session.expiresAt) > now()) {
      const reply = await send(session.accessToken)
      if (reply.status !== 401) return { session, reply }
    }

    const renewed = await refresh(session)
    if (renewed.error) return { session, reply: { error: renewed.error } }
    if (!renewed.session) return { session: null, reply: { status: 401 } }
    const reply = await send(renewed.session.accessToken)
    return { session: reply.status === 401 ? null : renewed.session, reply }
  }

  return { currentSession, signIn, withAccess }
}
