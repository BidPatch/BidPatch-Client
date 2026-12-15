import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { DEMO_ACCOUNT, DEMO_API_BASE_URL, DEMO_CANDIDATES } from '../extension/demo-data.mjs'

const { hostname: HOST, port, origin: API_ROOT } = new URL(DEMO_API_BASE_URL)
const PORT = Number(port)
const MAX_BODY_BYTES = 16 * 1024
const SESSION_MS = 15 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/
const fixtures = new Map(DEMO_CANDIDATES.map((notice) => [notice.noticeNumber, notice]))
const { id, name, email, password } = DEMO_ACCOUNT
const user = { id, name, email }

const page = (items = []) => ({ items, nextCursor: null })

function trackedNotice(fixture) {
  const created = Date.now()
  return {
    trackedNoticeId: `trk_demo_${fixture.noticeNumber}`,
    noticeNumber: fixture.noticeNumber,
    trackedAt: new Date(created).toISOString(),
    status: 'ACTIVE',
    collectionStatus: 'READY',
    latestVersion: {
      id: `ver_demo_${fixture.noticeNumber}`,
      versionNumber: 1,
      officialRevision: fixture.officialRevision ?? null,
      title: fixture.title.startsWith('[시연]') ? fixture.title : `[시연] ${fixture.title}`,
      bidDeadlineAt: new Date(created + 7 * DAY_MS).toISOString(),
      noticeAgency: 'BidPatch 시연 기관',
      attachments: [],
    },
  }
}

function importCandidates(body) {
  if (!Array.isArray(body?.candidates) || body.candidates.length === 0 || body.candidates.length > fixtures.size) {
    return null
  }
  const seen = new Set()
  for (const entry of body.candidates) {
    const fixture = fixtures.get(entry?.noticeNumber)
    if (!fixture || seen.has(entry.noticeNumber) ||
        (entry.officialRevision !== undefined && entry.officialRevision !== fixture.officialRevision)) return null
    seen.add(entry.noticeNumber)
  }
  return body.candidates.map(({ noticeNumber, officialRevision }) => ({ noticeNumber, officialRevision }))
}

function noticeResource(row, resource, params) {
  const { id: noticeVersionId, officialRevision } = row.latestVersion
  if (params.has('noticeVersionId') && params.get('noticeVersionId') !== noticeVersionId) return null
  switch (resource) {
    case undefined: return row
    case 'versions': return page([row.latestVersion])
    case 'checklist': return {
      noticeVersionId, status: 'READY', failure: null,
      checklist: { id: `cl_demo_${row.noticeNumber}`, noticeVersionId, items: [] },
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

export function createDemoApi({ webOrigin = 'http://localhost:5173' } = {}) {
  const web = new URL(webOrigin)
  if (web.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(web.hostname) ||
      web.pathname !== '/' || web.username || web.password || web.search || web.hash) {
    throw new Error('BIDPATCH_DEMO_WEB_ORIGIN은 HTTP 로컬 웹 주소여야 합니다.')
  }

  const sessions = new Map()
  const imports = new Map()
  const importKeys = new Map()
  const tracked = new Map()
  let refreshSession = null

  function issueAccessToken() {
    const accessToken = randomUUID()
    const expires = Date.now() + SESSION_MS
    sessions.set(accessToken, expires)
    return { accessToken, expiresAt: new Date(expires).toISOString() }
  }

  return async function demoApi(request) {
    const url = new URL(request.url)
    const origin = request.headers.get('origin')
    const method = request.method
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' })
    if (origin && (origin === web.origin || extensionOrigin.test(origin))) {
      headers.set('Access-Control-Allow-Origin', origin)
    }
    const json = (body, status = 200) => Response.json(body, { status, headers })
    const error = (status, code) => json({ code }, status)
    const route = url.pathname

    if (origin && !headers.has('Access-Control-Allow-Origin')) return error(403, 'DEMO_ORIGIN_NOT_ALLOWED')
    if (method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key')
      return new Response(null, { status: 204, headers })
    }

    if (method === 'POST' && route === '/api/v1/auth/login') {
      const credentials = await request.json().catch(() => null)
      if (credentials?.email !== email || credentials?.password !== password) return error(401, 'AUTH_REQUIRED')
      refreshSession = { token: randomUUID(), expires: Date.now() + 7 * DAY_MS }
      // Keep the user field for older web demo builds.
      return json({ user, ...issueAccessToken(), refreshToken: refreshSession.token })
    }
    if (method === 'POST' && route === '/api/v1/auth/refresh') {
      const credentials = await request.json().catch(() => null)
      if (!refreshSession || credentials?.refreshToken !== refreshSession.token || refreshSession.expires <= Date.now()) {
        return error(401, 'AUTH_REQUIRED')
      }
      return json(issueAccessToken())
    }

    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token || !(sessions.get(token) > Date.now())) {
      sessions.delete(token)
      return error(401, 'AUTH_REQUIRED')
    }
    if (method === 'POST' && route === '/api/v1/auth/logout') {
      sessions.clear()
      refreshSession = null
      return new Response(null, { status: 204, headers })
    }
    if (method === 'GET' && route === '/api/v1/users/me') return json({ user })

    if (method === 'POST' && route === '/api/v1/tracked-notice-imports') {
      const key = request.headers.get('idempotency-key')
      if (!key || key.length > 128) return error(400, 'IDEMPOTENCY_KEY_REQUIRED')
      const candidates = importCandidates(await request.json().catch(() => null))
      if (!candidates) return error(400, 'DEMO_CANDIDATES_REQUIRED')
      const body = JSON.stringify(candidates)
      const existing = importKeys.get(key)
      if (existing && existing.body !== body) return error(409, 'IDEMPOTENCY_KEY_CONFLICT')

      const importId = existing?.importId ?? `imp_demo_${randomUUID()}`
      if (!existing) {
        const items = candidates.map(({ noticeNumber, officialRevision: observedRevision }) => {
          const previous = tracked.get(noticeNumber)
          const row = previous ?? trackedNotice(fixtures.get(noticeNumber))
          tracked.set(noticeNumber, row)
          const confirmedRevision = row.latestVersion.officialRevision
          return {
            noticeNumber, observedRevision: observedRevision ?? null, confirmedRevision,
            collectedRevision: confirmedRevision, officialRevision: confirmedRevision,
            outcome: previous ? 'ALREADY_TRACKED' : 'TRACKED', trackedNoticeId: row.trackedNoticeId,
          }
        })
        imports.set(importId, { importId, status: 'COMPLETED', items, failure: null })
        importKeys.set(key, { importId, body })
      }
      headers.set('Location', `${route}/${importId}`)
      return json({ importId, status: 'QUEUED' }, 202)
    }

    if (method === 'GET') {
      const importMatch = route.match(/^\/api\/v1\/tracked-notice-imports\/([\w-]+)$/)
      if (importMatch) {
        const result = imports.get(importMatch[1])
        return result ? json(result) : error(404, 'RESOURCE_NOT_FOUND')
      }
      if (route === '/api/v1/tracked-notices') {
        const status = url.searchParams.get('status')
        return json(page([...tracked.values()].filter((row) => !status || row.status === status)))
      }
      const noticeMatch = route.match(/^\/api\/v1\/tracked-notices\/(trk_demo_([\w-]+))(?:\/([\w-]+))?$/)
      const row = noticeMatch && tracked.get(noticeMatch[2])
      const resource = row && noticeResource(row, noticeMatch[3], url.searchParams)
      if (resource) return json(resource)
    }

    return error(404, 'RESOURCE_NOT_FOUND')
  }
}

async function send(response, outgoing) {
  outgoing.writeHead(response.status, Object.fromEntries(response.headers))
  outgoing.end(Buffer.from(await response.arrayBuffer()))
}

function run() {
  const handle = createDemoApi({ webOrigin: process.env.BIDPATCH_DEMO_WEB_ORIGIN })
  const listener = createServer(async (incoming, outgoing) => {
    try {
      if (!incoming.url?.startsWith('/') ||
          ![`${HOST}:${PORT}`, `localhost:${PORT}`].includes(incoming.headers.host)) {
        return await send(Response.json({ code: 'DEMO_HOST_NOT_ALLOWED' }, { status: 403 }), outgoing)
      }
      const chunks = []
      let bytes = 0
      for await (const chunk of incoming) {
        bytes += chunk.length
        if (bytes > MAX_BODY_BYTES) {
          return await send(Response.json({ code: 'PAYLOAD_TOO_LARGE' }, { status: 413 }), outgoing)
        }
        chunks.push(chunk)
      }
      const request = new Request(`${API_ROOT}${incoming.url}`, {
        method: incoming.method, headers: incoming.headers, body: bytes ? Buffer.concat(chunks) : undefined,
      })
      await send(await handle(request), outgoing)
    } catch {
      if (!outgoing.headersSent) outgoing.writeHead(400, { 'Cache-Control': 'no-store' })
      outgoing.end()
    }
  })
  listener.on('error', (error) => {
    console.error(`로컬 시연 API를 실행하지 못했습니다. ${error.message}`)
    process.exitCode = 1
  })
  listener.listen(PORT, HOST, () => console.log(`BidPatch 시연 API: ${DEMO_API_BASE_URL}`))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run()
