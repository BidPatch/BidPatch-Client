export function evidencePage(location = '') {
  const match = location.match(/(?:\b(?:pp?|pages?)\.?\s*[:#]?\s*(\d+)|(\d+)\s*(?:쪽|페이지|면))/i)
  return Number(match?.[1] ?? match?.[2]) || 1
}

// Decomposed offsets remain additive when PDF.js splits a syllable across text runs.
export const normalizeText = (value: string) => value.normalize('NFKD').toLowerCase().replace(/\s+/g, '')
const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' })

export function matchingRuns(runs: string[], query: string) {
  const needle = normalizeText(query)
  const indexes = new Set<number>()
  if (!needle) return indexes
  // Chromium fallback fonts can encode a space as its own U+0001 PDF.js item.
  // Keep its slot so the search offsets still refer to the original page rectangles.
  const parts = runs.map((run) => run === '\u0001' ? '' : run)
  const text = normalizeText(parts.join(''))
  const graphemes = segmenter.segment(text)
  // A search for 시 must not match just the first two jamo of 실.
  const boundary = (i: number) => i === text.length || graphemes.containing(i)?.index === i
  function nextMatch(from: number) {
    let start = text.indexOf(needle, from)
    while (start !== -1 && !(boundary(start) && boundary(start + needle.length)))
      start = text.indexOf(needle, start + 1)
    return start
  }
  let match = nextMatch(0)
  let offset = 0
  for (const [i, run] of parts.entries()) {
    while (match !== -1 && match + needle.length <= offset)
      match = nextMatch(match + 1)
    if (match === -1) break
    const length = normalizeText(run).length
    offset += length
    if (length && match < offset) indexes.add(i)
  }
  return indexes
}
