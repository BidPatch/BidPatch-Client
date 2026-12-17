const structuralLine = /^(?:[-•·*▪▫◦※○●□■▶▷◆◇]|\d+[.)]|\(\d+\)|[가-힣]\.|[①-⑳]|\[)/

export function formatExcerpt(text: string) {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) => {
      const lines = paragraph
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      if (lines.length <= 1) return lines[0] ?? ''
      let result = lines[0]
      for (let i = 1; i < lines.length; i++) {
        const prev = lines[i - 1]
        const next = lines[i]
        const keepBreak =
          prev.includes('|') ||
          next.includes('|') ||
          /[.!?。:]$/.test(prev) ||
          structuralLine.test(next)
        if (keepBreak) result += '\n' + next
        else if (prev.endsWith('-')) result += next
        else result += ' ' + next
      }
      return result
    })
    .join('\n\n')
}
