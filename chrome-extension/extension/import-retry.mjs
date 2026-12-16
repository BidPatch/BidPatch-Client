import {
  MAX_CANDIDATES, normalizeRevision, requestCandidates, serializeCandidates, submittedCandidateKey,
} from './candidate-utils.mjs'

const ITEM_OUTCOMES = new Set(['TRACKED', 'ALREADY_TRACKED', 'SKIPPED_ENDED', 'UNVERIFIED', 'FAILED'])

export function isPending(operation) {
  return operation?.phase === 'sending' || operation?.phase === 'retryable'
}

export function overlappingPending(operations, selection, exceptId) {
  const selected = new Set(requestCandidates(selection).map(({ noticeNumber }) => noticeNumber.toUpperCase()))
  return operations.find((entry) => isPending(entry) && entry.id !== exceptId &&
    requestCandidates(entry).some(({ noticeNumber }) => selected.has(noticeNumber.toUpperCase())))
}

export function originalSelection(items) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_CANDIDATES) return null
  // officialRevision can be the revision collected later, never a substitute for the selection.
  if (items.some(item => !item || !Object.hasOwn(item, 'observedRevision') ||
      (item.observedRevision !== null && !normalizeRevision(item.observedRevision)))) return null
  const selection = serializeCandidates(items.map(item => ({
    noticeNumber: item.noticeNumber, officialRevision: item.observedRevision ?? undefined,
  })))
  return selection?.candidateCount === items.length ? selection : null
}

function matchesOriginalCandidate(item, original) {
  if (item?.noticeNumber !== original.noticeNumber.toUpperCase() || !ITEM_OUTCOMES.has(item.outcome)) return false
  if (item.retryable != null && typeof item.retryable !== 'boolean') return false
  // Older results omit this field. An explicit null means the original had no known revision.
  if (!Object.hasOwn(item, 'observedRevision')) return true
  if (item.observedRevision === null) return original.officialRevision === undefined
  const observed = normalizeRevision(item.observedRevision)
  return observed !== undefined && observed === normalizeRevision(original.officialRevision)
}

export function retrySelection(operation, result, operations) {
  const { failure, items } = result
  if (!Array.isArray(items)) return undefined
  const candidates = requestCandidates(operation)
  // Spring returns rows in request order. Reuse each matching original candidate.
  if (items.length !== candidates.length || !items.every((item, i) => matchesOriginalCandidate(item, candidates[i]))) return undefined
  // A later accepted request owns its rows, including when the user selected them manually.
  // A failure there can be handled in that newer request, never in two different batches.
  const covered = new Set()
  const index = operations.findIndex(entry => entry.id === operation.id)
  for (const entry of operations.slice(index + 1)) {
    if (entry.phase !== 'accepted') continue
    for (const row of requestCandidates(entry)) covered.add(submittedCandidateKey(row))
  }
  let hasUnverified = false
  const remaining = candidates.filter((candidate, index) => {
    if (covered.has(submittedCandidateKey(candidate))) return false
    const item = items[index]
    if (item.outcome === 'UNVERIFIED') {
      hasUnverified = true
      return true
    }
    if (result.status === 'COMPLETED' || item.outcome !== 'FAILED') return false
    // Historical jobs expose only a representative batch failure.
    return item.retryable === true || (item.retryable == null && failure?.retryable === true &&
      typeof failure.code === 'string' && failure.code.length > 0 && item.reasonCode === failure.code)
  })
  return { candidates: remaining, hasUnverified }
}

// Preparing a retry may recover a pending child. Submitting requires the
// exact selection the user confirmed, even for an already accepted child.
export function findRetryAttempt(operations, parent, prepare, approved) {
  return operations.findLast(entry => {
    if (entry.parentId !== parent.id) return false
    if (prepare) return isPending(entry)
    return approved && entry.selectionKey === approved.selectionKey && (isPending(entry) || entry.phase === 'accepted')
  })
}
