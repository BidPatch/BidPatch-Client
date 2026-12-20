export function evidencePage(location = '') {
  const match = location.match(/(?:\b(?:pp?|pages?)\.?\s*[:#]?\s*(\d+)|(\d+)\s*(?:쪽|페이지|면))/i)
  return Number(match?.[1] ?? match?.[2]) || 1
}

export const normalizeText = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

// A PDF can split one word or a sentence across multiple text runs.
export function matchingRuns(runs: string[], query: string) {
  const needle = normalizeText(query)
  const parts = runs.map(normalizeText)
  const text = parts.join('')
  const indexes = new Set<number>()
  if (!needle) return indexes
  let match = text.indexOf(needle)
  let offset = 0
  for (const [i, part] of parts.entries()) {
    while (match !== -1 && match + needle.length <= offset)
      match = text.indexOf(needle, match + needle.length)
    if (match === -1) break
    if (part && match < offset + part.length) indexes.add(i)
    offset += part.length
  }
  return indexes
}
