import type { Notice } from '../model.ts'

// Spring commits the revision before it schedules reviews for each user's files.
// Only bridge that gap. A normal NOT_REQUESTED is a stable, manual state.
export function createReviewFollowUp() {
  const attempts = new Map<string, { version: string; count: number }>()
  return (notice: Notice, consume = false) => {
    const version = notice.versionId
    if (!version || notice.historical || notice.refreshFailed || notice.status !== 'ACTIVE' ||
      notice.phase !== 'NOT_REQUESTED' || notice.checklistStatus !== 'READY' ||
      !notice.items.length || !notice.documents.some((doc) => doc.current) ||
      !notice.comparisons?.some((c) => c.toVersionId === version && c.comparisonStatus === 'READY')
    ) return false

    const last = attempts.get(notice.id)
    const count = last?.version === version ? last.count : 0
    if (count >= 2) return false
    if (consume) attempts.set(notice.id, { version, count: count + 1 })
    return true
  }
}
