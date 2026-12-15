import { problem } from './import-errors.mjs'

export function isSuccess(status) {
  return status >= 200 && status < 300
}

export function createImportApi({ apiBaseUrl, fetch: fetchImpl, timeoutMs }) {
  const apiBase = new URL(apiBaseUrl)
  apiBase.pathname = apiBase.pathname.replace(/\/?$/u, '/')

  async function request(route, { method = 'POST', body, accessToken, key, readJsonOn } = {}) {
    const headers = new Headers({ Accept: 'application/json' })
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
    if (key) headers.set('Idempotency-Key', key)

    const controller = new AbortController()
    let timeout
    try {
      const send = async () => {
        const reply = await fetchImpl(new URL(route, apiBase).href, {
          method, headers, body, signal: controller.signal,
          credentials: 'omit', cache: 'no-store', redirect: 'error',
        })
        const data = readJsonOn?.(reply.status) ? await reply.json().catch(() => null) : null
        return { status: reply.status, data }
      }
      const deadline = new Promise((resolve) => {
        timeout = setTimeout(() => {
          resolve({ error: problem('REQUEST_TIMEOUT') })
          controller.abort()
        }, timeoutMs)
      })
      return await Promise.race([send(), deadline])
    } catch {
      return { error: problem('NETWORK_ERROR') }
    } finally {
      clearTimeout(timeout)
    }
  }

  return {
    baseUrl: apiBase.href,
    login: (email, password) => request('auth/login', {
      body: JSON.stringify({ email, password }), readJsonOn: isSuccess,
    }),
    profile: accessToken => request('users/me', { method: 'GET', accessToken, readJsonOn: isSuccess }),
    refresh: refreshToken => request('auth/refresh', {
      body: JSON.stringify({ refreshToken }), readJsonOn: isSuccess,
    }),
    logout: accessToken => request('auth/logout', { accessToken }),
    submit: (accessToken, { body, key }) => request('tracked-notice-imports', {
      body, key, accessToken, readJsonOn: status => status === 202 || status === 503,
    }),
    result: (accessToken, importId) => request(`tracked-notice-imports/${encodeURIComponent(importId)}`, {
      method: 'GET', accessToken, readJsonOn: isSuccess,
    }),
  }
}
