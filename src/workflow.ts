import { demoNow, initialNotices } from './data.ts'
import type { Doc, Item, Notice, Route } from './model.ts'

export function parseRoute(hash: string): Route {
  const [page, query] = hash.replace(/^#\/?/, '').split('?')
  const params = new URLSearchParams(query)
  const tab = params.get('tab')
  const id = params.get('id') ?? undefined
  const itemId = params.get('itemId') ?? undefined
  if (page === 'detail' && id) {
    return {
      page,
      id,
      itemId,
      tab: tab === 'changes' || tab === 'documents' || tab === 'submission' ? tab : 'checklist',
    }
  }
  if (page === 'notices' || page === 'changes' || page === 'tasks' || page === 'documents') {
    return { page, filter: params.get('filter') ?? undefined }
  }
  return { page: 'home' }
}

export function hrefFor({ page, ...options }: Route) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options)) if (value) params.set(key, value)
  return '#/' + page + (params.size ? '?' + params.toString() : '')
}

export function currentDocs(docs: Doc[]) {
  const replaced = new Set(docs.map((d) => d.replacesDocumentId))
  return docs.filter((d) => !replaced.has(d.id))
}

// A scripted demonstration. No file bytes are read or sent to an analysis service.
function simulate(item: Item, docs: Doc[]): Item {
  const match = (pattern: RegExp) => docs.find((d) => pattern.test(d.name))
  const original =
    item.documentEvidence && docs.find((d) => !d.file && d.name === item.documentEvidence?.file)
  if (item.id === 'joint') return item
  const candidate =
    item.id === 'proof'
      ? match(/실적|proof/i)
      : item.id === 'plan'
        ? match(/계획|plan/i)
        : item.id === 'access'
          ? match(/제안|접근성|proposal/i)
          : match(/사업자|license/i)
  if (item.id === 'proof') {
    const second = docs.find((d) => d.file && /실적|proof/i.test(d.name))
    if (original && second) {
      return {
        ...item,
        status: 'MET',
        reason: '데모에서 기존 증명서와 추가 증명서 각 1건을 반영한 예시입니다.',
        nextAction: '실제 제출 전 서류 내용을 확인하세요.',
        documentEvidence: {
          file: second.name,
          location: '모의 검토',
          excerpt: '파일 내용은 분석하지 않았습니다.',
        },
      }
    }
  }
  if (original) return item
  if (candidate)
    return {
      ...item,
      status: 'CHECK',
      reason: '파일이 추가되었습니다. 데모에서는 내용을 분석하지 않습니다.',
      nextAction: item.title + ' 내용 확인',
      documentEvidence: {
        file: candidate.name,
        location: '모의 검토',
        excerpt: '실제 서류 내용을 직접 확인하세요.',
      },
    }
  if (item.documentEvidence)
    return {
      ...item,
      status: 'MISSING',
      reason: '검토 파일에서 확인되지 않음',
      nextAction: item.title + ' 파일 확인',
      documentEvidence: undefined,
    }
  return item
}

export function finishReview(notice: Notice): Notice {
  const initial = initialNotices.find((n) => n.id === notice.id)
  const docs = currentDocs(notice.documents)
  return {
    ...notice,
    phase: 'READY',
    items: (initial ?? notice).items.map((item) => simulate(item, docs)),
  }
}

export function setSubmission(n: Notice, code: string, submitted: boolean): Notice {
  if (n.revision === null || n.phase !== 'READY') return n
  return {
    ...n,
    units: n.units.map((u) => (u.code === code ? { ...u, markedAt: submitted ? demoNow : null } : u)),
  }
}
