import type { Doc } from '../model.ts'
import { currentDocs } from '../workflow.ts'

export const MAX_BYTES = 300 * 1024 * 1024

export function uploadBudget(documents: Doc[] | null, replacesId?: string) {
  if (documents === null) return null
  const current = currentDocs(documents)
  const used = current.reduce((total, doc) => total + doc.size, 0)
  const target = current.find((doc) => doc.id === replacesId)
  const available = MAX_BYTES - used + (target?.size ?? 0)
  return { used, target, available }
}

export async function validatePdf(
  file: File,
  documents: Doc[] | null,
  replacesId?: string,
): Promise<string | null> {
  if (file.name.length > 255) return '확장자를 포함해 파일 이름을 255자 이내로 줄여 주세요.'
  if (!/\.pdf$/i.test(file.name)) return 'PDF 파일(.pdf)만 업로드할 수 있어요.'
  if (!file.name.slice(0, -4).trim() || /[\\/\r\n]/.test(file.name)) {
    return '경로 없이 파일 이름과 .pdf 확장자를 입력해 주세요.'
  }
  if (file.size <= 5) return 'PDF 파일의 내용이 비어 있거나 손상됐어요. 다른 파일을 선택해 주세요.'
  const budget = uploadBudget(documents, replacesId)
  if (!budget) return '서류 목록을 다시 불러온 뒤 파일을 선택해 주세요.'
  const { target, available } = budget
  if (replacesId !== undefined && !target) {
    return '교체할 서류가 변경됐어요. 현재 서류 목록에서 다시 선택해 주세요.'
  }
  if (file.size > available) {
    return '공고별 서류 용량은 총 300 MiB까지예요. 파일 크기를 줄이거나 기존 서류를 삭제해 주세요.'
  }
  try {
    if ((await file.slice(0, 5).text()) !== '%PDF-') {
      return '파일 내용이 PDF 형식이 아니에요. PDF로 저장한 뒤 다시 선택해 주세요.'
    }
  } catch {
    return '파일을 읽을 수 없어요. 파일을 다시 선택해 주세요.'
  }
  return null
}
