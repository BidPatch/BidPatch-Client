import { demoNow, initialNotices } from './data.ts'
import { currentDocs, finishReview } from './workflow.ts'
import type { Notice, Item } from './model.ts'
import type { Version } from './api/types.ts'

type Snapshot = { items: Item[]; documentIds: string[]; versionId: string }
export interface DemoNotice extends Notice {
  snapshots?: Record<string, Snapshot>
}

function version(n: Notice, versionNumber: number, officialRevision: string | null): Version {
  return {
    id: n.id + '-v' + versionNumber,
    versionNumber,
    officialRevision,
    title: n.title,
    bidDeadlineAt: n.deadline,
  }
}

export function createDemo(): DemoNotice[] {
  return initialNotices.map((n) => {
    if (!n.version) return n
    const current = version(n, n.version, n.revision)
    const versions = [current]
    if (n.previousRevision) {
      const old = version(n, n.version - 1, n.previousRevision)
      if (n.id === 'portal') old.bidDeadlineAt = '2026-12-12T14:00:00+09:00'
      versions.push(old)
    }
    const documentIds = currentDocs(n.documents).map((d) => d.id)
    return {
      ...n,
      versionId: current.id,
      versions,
      checklistStatus: 'READY',
      comparisonStatus: 'READY',
      reviewDocumentIds: documentIds,
      reviewResultId: 'demo-1',
      history: [{ reviewId: 'demo-1', status: 'READY', createdAt: n.reviewCompletedAt ?? demoNow }],
      snapshots: { 'demo-1': { items: n.items, documentIds, versionId: current.id } },
    }
  })
}

export function completeDemo(n: DemoNotice): DemoNotice {
  const next = finishReview(n)
  const documentIds = currentDocs(n.documents).map((d) => d.id)
  if (!documentIds.length || !n.versionId)
    return { ...next, reviewDocumentIds: [], reviewCompletedAt: undefined, reviewResultId: undefined }
  const reviewId = 'demo-' + ((n.history?.length ?? 0) + 1)
  const run = { reviewId, status: 'READY' as const, createdAt: demoNow }
  return {
    ...next,
    reviewResultId: reviewId,
    reviewCompletedAt: demoNow,
    history: [run, ...(n.history ?? [])],
    reviewDocumentIds: documentIds,
    snapshots: {
      ...n.snapshots,
      [reviewId]: { items: next.items, documentIds, versionId: n.versionId },
    },
  }
}

export function demoSelection(n: DemoNotice, versionId?: string, reviewId?: string): Notice | undefined {
  if ((!versionId || n.versionId === versionId) && !reviewId) return n
  const v = n.versions?.find((entry) => entry.id === (versionId ?? n.versionId))
  if (!v) return
  if (reviewId) {
    const saved = n.snapshots?.[reviewId]
    if (!saved || saved.versionId !== v.id) return
    return {
      ...n,
      reviewId,
      historical: true,
      phase: 'READY',
      items: saved.items,
      reviewDocumentIds: saved.documentIds,
    }
  }
  const original = initialNotices.find((row) => row.id === n.id)!
  const items = original.items
    .filter((item) => item.id !== 'access')
    .map((item) => {
      if (item.id !== 'proof') return item
      return {
        ...item,
        status: 'MET' as const,
        noticeEvidence: original.changes[0].before,
        requirement: { ...item.requirement!, criteria: '유사 사업 수행 실적 1건 이상' },
        reason: '기존 공고에서 요구한 실적 1건이 확인되었습니다.',
        nextAction: '추가 조치가 없습니다.',
      }
    })
  return {
    ...n,
    historical: true,
    versionId: v.id,
    version: v.versionNumber,
    deadline: v.bidDeadlineAt,
    revision: v.officialRevision,
    previousRevision: null,
    changes: [],
    items,
    phase: 'READY',
    history: [],
    reviewDocumentIds: original.documents.map((d) => d.id),
    units: n.units.map((unit) => ({
      ...unit,
      markedAt: v.officialRevision === n.revision ? unit.markedAt : null,
    })),
  }
}
