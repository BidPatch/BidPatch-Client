export interface User {
  id: string
  name: string
  email: string
}
export interface Session {
  user: User
  accessToken: string
  expiresAt: string
}
export interface Page<T> {
  items: T[]
  nextCursor: string | null
}
export interface Failure {
  code?: string
  message?: string
  retryable?: boolean
}
export type Job = 'QUEUED' | 'RUNNING' | 'READY' | 'FAILED'
export type ReviewStatus = Job | 'NO_UPLOADS' | 'WAITING_FOR_CHECKLIST'
export interface Candidate {
  noticeNumber: string
  officialRevision?: string
}
export type ImportOutcome = 'TRACKED' | 'ALREADY_TRACKED' | 'SKIPPED_ENDED' | 'UNVERIFIED' | 'FAILED'
export interface ImportResult {
  importId: string
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIAL_FAILED' | 'FAILED'
  items: {
    noticeNumber: string
    officialRevision?: string | null
    outcome: ImportOutcome
    trackedNoticeId?: string | null
    reasonCode?: string | null
  }[] | null
  failure?: Failure | null
}
export interface Attachment {
  id: string
  fileName: string
  sourceUrl?: string | null
}
export interface NoticeMetadata {
  officialRevision: string | null
  title: string
  bidDeadlineAt: string | null
  noticeKind?: string | null
  noticeAgency?: string | null
  demandAgency?: string | null
  publishedAt?: string | null
  sourceUrl?: string | null
}
export interface Version extends NoticeMetadata {
  id: string
  versionNumber: number
  collectedAt?: string | null
  attachments?: Attachment[]
}
export interface Tracked {
  trackedNoticeId: string
  noticeNumber: string
  trackedAt: string
  status: 'ACTIVE' | 'ENDED' | 'UNKNOWN'
  latestVersion: Version | null
  publicMetadata?: NoticeMetadata | null
  collectionStatus?: Job
}
export interface NoticeProof {
  noticeVersionId: string
  attachmentId: string | null
  location: string
  excerpt: string
}
export interface FileProof {
  documentId: string
  location: string
  excerpt: string
}
export interface Requirement {
  applicability: string | null
  requiredDocuments: string[]
  criteria: string | null
  dueAt: string | null
  submissionMethod: string | null
}
export interface ChecklistItem extends Requirement {
  id: string
  previousItemId: string | null
  title: string
  evidence: NoticeProof[]
}
export interface Checklist {
  noticeVersionId: string
  status: Job
  checklist: { id: string; noticeVersionId: string; items: ChecklistItem[] } | null
  failure: Failure | null
}
export interface DocumentDto {
  id: string
  fileName: string
  mediaType: string
  sizeBytes: number
  uploadedAt: string
  replacesDocumentId: string | null
  isCurrent?: boolean
}
export interface ReviewItem {
  checklistItemId: string
  status: 'SATISFIED' | 'NEEDS_UPDATE' | 'MISSING' | 'CHECK'
  reason: string
  nextAction: string
  noticeEvidence: NoticeProof[]
  documentEvidence: FileProof[]
}
export interface ReviewRun {
  reviewId: string
  status: ReviewStatus
  createdAt: string
}
export interface Review {
  noticeVersionId: string
  status: ReviewStatus
  result: {
    id: string
    noticeVersionId: string
    checklistId: string
    documentIds: string[]
    completedAt: string
    items: ReviewItem[]
  } | null
  history: ReviewRun[]
  nextCursor: string | null
  failure: Failure | null
}
export interface Comparison {
  changeId: string
  fromVersionId: string
  toVersionId: string
  detectedAt: string
  comparisonStatus: Job
  changes:
    | {
        category: 'REQUIREMENT' | 'DEADLINE' | 'ATTACHMENT' | 'GENERAL'
        kind: string
        summary: string
        checklistItemIds: { before: string[]; after: string[] }
        beforeEvidence: NoticeProof[]
        afterEvidence: NoticeProof[]
      }[]
    | null
  failure: Failure | null
}
export interface Submission {
  unitCode: 'PRICE_BID' | 'JOINT_AGREEMENT' | 'PROPOSAL'
  label: string
  applicability: string | null
  markedSubmitted: boolean
  markSource: 'USER_REPORTED' | null
  markedAt: string | null
}
export interface Submissions {
  noticeVersionId: string | null
  officialRevision: string | null
  checklistStatus: Job | null
  items: Submission[]
}
