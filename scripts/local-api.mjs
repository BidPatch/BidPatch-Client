// In-memory examples for the local web launcher. Never queries G2B, Spring or a database.
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const user = { id: 'demo-user', name: 'BidPatch 시연 계정', email: 'demo@bidpatch.example' }
const fixtures = new Map([
  ['R99BK00000001', { title: '[시연] 공공 데이터 플랫폼 운영', officialRevision: '001' }],
  ['R99BK00000002', { title: '[시연] 통합 웹서비스 구축', officialRevision: '003' }],
])
const page = (items = []) => ({ items, nextCursor: null })
const webOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173']
const refreshCookie = 'bidpatch_example_refresh'
const cookieOptions = '; Path=/api/v1/auth; HttpOnly; SameSite=Strict'
const sessionSeconds = 24 * 60 * 60

function makeRow(noticeNumber, fixture) {
  const now = Date.now()
  return {
    trackedNoticeId: 'trk_demo_' + randomUUID(),
    noticeNumber,
    trackedAt: new Date(now).toISOString(),
    status: 'ACTIVE',
    collectionStatus: 'READY',
    latestVersion: {
      ...fixture,
      id: 'ver_demo_' + noticeNumber,
      versionNumber: 1,
      bidDeadlineAt: new Date(now + 7 * 86400000).toISOString(),
      noticeAgency: 'BidPatch 시연 기관',
      attachments: [],
    },
  }
}

function noticeResource(row, resource, params) {
  const { id: noticeVersionId, officialRevision } = row.latestVersion
  if (params.has('noticeVersionId') && params.get('noticeVersionId') !== noticeVersionId) return null
  switch (resource) {
    case undefined: return row
    case 'versions': return page([row.latestVersion])
    case 'checklist': return {
      noticeVersionId, status: 'READY', failure: null,
      checklist: { id: 'cl_demo_' + row.noticeNumber, noticeVersionId, items: [] },
    }
    case 'review-results': return {
      noticeVersionId, status: 'NO_UPLOADS', result: null, history: [], nextCursor: null, failure: null,
    }
    case 'submission-statuses': return { noticeVersionId, officialRevision, checklistStatus: 'READY', items: [] }
    case 'documents':
    case 'changes': return page()
    default: return null
  }
}

function singleCandidate(body) {
  if (!Array.isArray(body?.candidates) || body.candidates.length !== 1) return null
  const { noticeNumber, officialRevision = null } = body.candidates[0] ?? {}
  if (typeof noticeNumber !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(noticeNumber)) return null
  if (officialRevision !== null && (typeof officialRevision !== 'string' || !/^\d{1,3}$/.test(officialRevision))) return null
  return { noticeNumber: noticeNumber.toUpperCase(), observedRevision: officialRevision }
}

function resolveCandidate(candidate, tracked) {
  const { noticeNumber, observedRevision } = candidate
  const fixture = fixtures.get(noticeNumber)
  const item = {
    ...candidate, confirmedRevision: null, collectedRevision: null, officialRevision: null,
    trackedNoticeId: null, reasonCode: null,
  }
  const skipped = (outcome, reasonCode) => ({ ...item, outcome, reasonCode })
  if (noticeNumber === 'R99BK00000003') return skipped('SKIPPED_ENDED', 'BID_ENDED')
  if (noticeNumber === 'R99BK00000004') return skipped('FAILED', 'UPSTREAM_UNAVAILABLE')
  if (noticeNumber === 'R99BK00000005') return skipped('UNVERIFIED', 'STATUS_UNVERIFIED')
  if (!fixture) return skipped('UNVERIFIED', 'NOTICE_NOT_FOUND')
  if (Number(observedRevision) > Number(fixture.officialRevision)) return skipped('FAILED', 'STALE_REVISION')

  const previous = tracked.get(noticeNumber)
  const row = previous ?? makeRow(noticeNumber, fixture)
  tracked.set(noticeNumber, row)
  return {
    ...item,
    outcome: previous ? 'ALREADY_TRACKED' : 'TRACKED',
    trackedNoticeId: row.trackedNoticeId,
    confirmedRevision: fixture.officialRevision,
    collectedRevision: row.latestVersion.officialRevision,
    officialRevision: row.latestVersion.officialRevision,
  }
}

export function createLocalApi({ schedule = (finish) => setTimeout(finish, 300) } = {}) {
  const sessions = new Map()
  const imports = new Map()
  const importKeys = new Map()
  const tracked = new Map()

  return async function handle(request) {
    const url = new URL(request.url)
    const route = url.pathname
    const method = request.method
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    const json = (body, status = 200) => Response.json(body, { status, headers })
    const error = (status, code) => json({ code }, status)
    const empty = () => new Response(null, { status: 204, headers })
    const origin = request.headers.get('origin')
    if (origin && !webOrigins.includes(origin)) return error(403, 'DEMO_ORIGIN_NOT_ALLOWED')

    const cookie = request.headers.get('cookie')?.split(/;\s*/)
      .find((value) => value.startsWith(refreshCookie + '='))?.slice(refreshCookie.length + 1)
    if (method === 'POST' && route.startsWith('/api/v1/auth/')) {
      if (request.headers.get('X-BidPatch-Client') !== 'web') return error(400, 'INVALID_REQUEST')
      if (route === '/api/v1/auth/login' || route === '/api/v1/auth/refresh') {
        if (route === '/api/v1/auth/login') {
          const body = await request.json().catch(() => null)
          if (body?.email !== user.email || body?.password !== 'BidPatchDemo123!') return error(401, 'AUTH_REQUIRED')
        } else if (!(sessions.get(cookie)?.validUntil > Date.now())) {
          return error(401, 'AUTH_REQUIRED')
        }
        sessions.delete(cookie)
        const accessToken = randomUUID()
        const refresh = randomUUID()
        const expires = Date.now() + 15 * 60 * 1000
        sessions.set(refresh, { accessToken, expires, validUntil: Date.now() + sessionSeconds * 1000 })
        headers.set('Set-Cookie', refreshCookie + '=' + refresh + cookieOptions + '; Max-Age=' + sessionSeconds)
        return json({ accessToken, expiresAt: new Date(expires).toISOString() })
      }
    }

    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    const session = [...sessions.entries()].find(([, s]) => s.accessToken === token && s.expires > Date.now())
    if (!session) return error(401, 'AUTH_REQUIRED')
    if (method === 'POST' && route === '/api/v1/auth/logout') {
      sessions.delete(session[0])
      headers.set('Set-Cookie', refreshCookie + '=' + cookieOptions + '; Max-Age=0')
      return empty()
    }
    if (method === 'GET' && route === '/api/v1/users/me') return json({ user })

    if (method === 'POST' && route === '/api/v1/tracked-notice-imports') {
      const key = request.headers.get('idempotency-key')
      const candidate = singleCandidate(await request.json().catch(() => null))
      if (!key || !/^[!-~]{1,255}$/.test(key) || !candidate) return error(400, 'INVALID_REQUEST')
      const fingerprint = JSON.stringify(candidate)
      const previous = importKeys.get(key)
      if (previous && previous.fingerprint !== fingerprint) return error(409, 'IDEMPOTENCY_KEY_CONFLICT')
      const job = previous?.job ?? { importId: 'imp_demo_' + randomUUID(), status: 'QUEUED', items: null, failure: null }
      if (!previous) {
        imports.set(job.importId, job)
        importKeys.set(key, { job, fingerprint })
        schedule(() => {
          const item = resolveCandidate(candidate, tracked)
          job.items = [item]
          job.status = item.outcome === 'FAILED' ? 'FAILED' : 'COMPLETED'
          if (item.outcome === 'FAILED') {
            job.failure = { code: item.reasonCode, message: '시연용 조회 실패입니다.', retryable: true }
          }
        })
      }
      headers.set('Location', route + '/' + job.importId)
      return json({ importId: job.importId, status: job.status }, 202)
    }

    const importMatch = route.match(/^\/api\/v1\/tracked-notice-imports\/([\w-]+)$/)
    if (method === 'GET' && importMatch) {
      const job = imports.get(importMatch[1])
      if (job) return json(job)
    }
    if (method === 'GET' && route === '/api/v1/tracked-notices') {
      const status = url.searchParams.get('status')
      return json(page([...tracked.values()].filter((row) => !status || row.status === status)))
    }
    const match = route.match(/^\/api\/v1\/tracked-notices\/([\w-]+)(?:\/([\w-]+))?$/)
    const row = match && [...tracked.values()].find((value) => value.trackedNoticeId === match[1])
    if (row && method === 'DELETE' && !match[2]) {
      tracked.delete(row.noticeNumber)
      return empty()
    }
    if (row && method === 'GET') {
      const resource = noticeResource(row, match[2], url.searchParams)
      if (resource) return json(resource)
    }
    return error(404, 'RESOURCE_NOT_FOUND')
  }
}

function run() {
  const handle = createLocalApi()
  const hosts = ['127.0.0.1:8788', 'localhost:8788', ...webOrigins.map((origin) => new URL(origin).host)]
  const listener = createServer(async (incoming, outgoing) => {
    outgoing.setHeader('Cache-Control', 'no-store')
    if (!incoming.url?.startsWith('/api/v1/') || !hosts.includes(incoming.headers.host)) {
      outgoing.writeHead(403).end()
      return
    }
    try {
      const chunks = []
      let bytes = 0
      for await (const chunk of incoming) {
        bytes += chunk.length
        if (bytes > 16 * 1024) {
          outgoing.writeHead(413).end()
          return
        }
        chunks.push(chunk)
      }
      const request = new Request('http://127.0.0.1:8788' + incoming.url, {
        method: incoming.method, headers: incoming.headers, body: bytes ? Buffer.concat(chunks) : undefined,
      })
      const response = await handle(request)
      outgoing.writeHead(response.status, Object.fromEntries(response.headers))
      outgoing.end(Buffer.from(await response.arrayBuffer()))
    } catch {
      if (!outgoing.headersSent) outgoing.writeHead(400)
      outgoing.end()
    }
  })
  listener.on('error', (error) => {
    console.error('로컬 시연 API 실행 실패', error.message)
    process.exitCode = 1
  })
  listener.listen(8788, '127.0.0.1', () => console.log('BidPatch 예제 공고 전용 API · 127.0.0.1:8788'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run()
