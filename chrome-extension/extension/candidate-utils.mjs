export const MAX_CANDIDATES = 100

// A changed representation in a reread invalidates the displayed choice.
// Only a comparison between submitted rows may normalize the revision.
export function displayedCandidateKey(candidate) {
  return JSON.stringify([candidate.noticeNumber, candidate.officialRevision ?? null])
}

export function submittedCandidateKey(candidate) {
  return JSON.stringify([candidate.noticeNumber.toUpperCase(), normalizeRevision(candidate.officialRevision)])
}

export function selectedCandidates(candidates, selected) {
  return candidates
    .filter(candidate => selected.get(candidate.noticeNumber) === displayedCandidateKey(candidate))
    .map(({ noticeNumber, officialRevision }) => officialRevision ? { noticeNumber, officialRevision } : { noticeNumber })
}

export function normalizeRevision(value) {
  return typeof value === 'string' && /^\d{1,3}$/u.test(value) ? value.padStart(3, '0') : undefined
}

export function serializeCandidates(candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null

  const selected = new Map()
  for (const candidate of candidates) {
    if (typeof candidate?.noticeNumber !== 'string') return null
    const noticeNumber = candidate.noticeNumber.trim().toUpperCase()
    if (!/^[A-Z0-9-]{1,64}$/u.test(noticeNumber)) return null

    const supplied = candidate.officialRevision
    const officialRevision = normalizeRevision(supplied)
    if (supplied !== undefined && officialRevision === undefined) return null
    if (selected.has(noticeNumber) && selected.get(noticeNumber).officialRevision !== officialRevision) return null
    const entry = officialRevision === undefined ? { noticeNumber } : { noticeNumber, officialRevision }
    selected.set(noticeNumber, entry)
  }
  const entries = [...selected.values()]
  return {
    body: JSON.stringify({ candidates: entries }),
    selectionKey: JSON.stringify([...selected.keys()].sort().map((number) => [number, selected.get(number).officialRevision])),
    candidateCount: entries.length,
  }
}

export function requestCandidates(operation) {
  return JSON.parse(operation.body).candidates
}
