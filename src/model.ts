export type Page = 'home' | 'notices' | 'changes' | 'tasks' | 'documents' | 'detail'
export type Tab = 'checklist' | 'changes' | 'documents' | 'submission'
export interface Route {
  page: Page
  id?: string
  tab?: Tab
  itemId?: string
  filter?: string
}
export type Go = (route: Route) => void
export type Status = 'MET' | 'NEEDS_UPDATE' | 'MISSING' | 'CHECK'
export type Phase = 'READY' | 'COLLECTING' | 'REVIEWING' | 'FAILED'
export interface Evidence { file: string; location: string; excerpt: string }
export interface Item {
  id: string
  title: string
  status: Status
  reason: string
  nextAction: string
  noticeEvidence: Evidence
  documentEvidence?: Evidence
}
export interface Change {
  id: string
  category: '요건 변경' | '마감 변경' | '첨부 변경'
  summary: string
  before: Evidence
  after: Evidence
  detectedAt: string
  itemId?: string
}
export interface Doc {
  id: string
  name: string
  uploadedAt: string
  size: number
  replacesDocumentId?: string
  file?: File
}
export interface Unit { code: string; label: string; markedAt: string | null }
export interface Notice {
  id: string
  title: string
  agency: string
  number: string
  revision: string | null
  previousRevision: string | null
  version: number
  deadline: string | null
  status: 'ACTIVE' | 'ENDED' | 'UNKNOWN'
  phase: Phase
  items: Item[]
  changes: Change[]
  documents: Doc[]
  units: Unit[]
}
export interface ViewProps {
  notices: Notice[]
  go: Go
  route: Route
  now: string
}
export interface DetailProps extends ViewProps {
  notice: Notice
  upload: (file: File, replacesDocumentId?: string) => void
  remove: (documentId: string) => void
  mark: (unitCode: string, submitted: boolean) => void
}
