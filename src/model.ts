import type { NoticeRegistration } from './api/useNoticeRegistration'
import type { Attachment, Comparison, Job, Requirement, ReviewRun, Version } from './api/types.ts'
export type Page = 'home' | 'notices' | 'changes' | 'tasks' | 'documents' | 'detail'
export type Tab = 'checklist' | 'changes' | 'documents' | 'submission'
export interface Route {
  page: Page
  calendarDay?: string
  id?: string
  tab?: Tab
  itemId?: string
  importId?: string
  noticeNumber?: string
  versionId?: string
  reviewId?: string
  filter?: string
}
export type Go = (route: Route) => void
export type Status = 'MET' | 'NEEDS_UPDATE' | 'MISSING' | 'CHECK'
export type Phase =
  | 'READY'
  | 'COLLECTING'
  | 'REVIEWING'
  | 'FAILED'
  | 'NO_UPLOADS'
  | 'WAITING_FOR_CHECKLIST'
  | 'NOT_REQUESTED'
  | 'QUEUED'
  | 'RUNNING'
export interface Evidence {
  file: string
  location: string
  excerpt: string
  attachmentId?: string
  noticeVersionId?: string
  documentId?: string
}
export interface Item {
  previousItemId?: string | null
  id: string
  title: string
  status: Status
  reason: string
  nextAction: string
  unreviewed?: boolean
  requirement?: Requirement
  noticeEvidenceList?: Evidence[]
  documentEvidenceList?: Evidence[]
  noticeEvidence: Evidence
  documentEvidence?: Evidence
}
export interface Change {
  id: string
  changeId?: string
  category: '요건 변경' | '자격 변경' | '마감 변경' | '첨부 변경' | '재제출 안내' | '일반 변경'
  summary: string
  beforeList?: Evidence[]
  afterList?: Evidence[]
  beforeIds?: string[]
  afterIds?: string[]
  fromVersionId?: string
  toVersionId?: string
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
  current?: boolean
  file?: File
}
export interface Unit {
  applicability?: string | null
  code: string
  label: string
  markedAt: string | null
}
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
  versionId?: string
  versions?: Version[]
  reviewDocumentIds?: string[]
  reviewResultId?: string
  reviewCompletedAt?: string
  comparisons?: Pick<Comparison, 'changeId' | 'fromVersionId' | 'toVersionId' | 'detectedAt' | 'comparisonStatus'>[]
  unavailable?: string[]
  refreshFailed?: boolean
  history?: ReviewRun[]
  reviewId?: string
  historical?: boolean
  collectionStatus?: Job
  checklistStatus?: string
  comparisonStatus?: string
  sourceUrl?: string | null
  demandAgency?: string | null
  attachments?: Attachment[]
  failure?: string
  phase: Phase
  items: Item[]
  changes: Change[]
  documentLoadState?: 'LOADING' | 'READY' | 'FAILED'
  documents: Doc[]
  units: Unit[]
}
export interface ViewProps {
  live?: boolean
  registration?: NoticeRegistration
  notices: Notice[]
  go: Go
  route: Route
  now: string
}
export interface PreviewTarget {
  name: string
  attachmentId?: string
  versionId?: string
  doc?: Doc
  location?: string
  excerpt?: string
}
export interface DetailProps extends ViewProps {
  readPdf?: (target: PreviewTarget, signal: AbortSignal) => Promise<Blob>
  preview?: (target: PreviewTarget) => void
  loadPrevious?: (versionId: string) => Promise<Notice | undefined>
  notice: Notice
  busy?: boolean
  untrack?: () => void
  download?: (doc: Doc) => void
  attachment?: (id: string, name: string, versionId: string) => void
  selectVersion?: (id: string, reviewId?: string) => void
  upload: (file: File, replacesDocumentId?: string) => void
  documentPending?: boolean
  reloadDocuments?: () => void
  remove: (documentId: string) => void
  startReview?: () => void
  mark: (unitCode: string, submitted: boolean) => void
}
