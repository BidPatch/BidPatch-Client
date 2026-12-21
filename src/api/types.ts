export interface User {
  id: string
  name: string
  email: string
  emailVerifiedAt?: string | null
  emailNotificationsEnabled?: boolean
}
export interface EmailVerificationSent {
  email: string
  expiresAt: string
  resendAvailableAt: string
}
export interface EmailVerificationToken {
  email: string
  verificationToken: string
  expiresAt: string
}
export interface AccessTokenResponse {
  accessToken: string
  expiresAt: string
}
export interface Session extends AccessTokenResponse {
  user: User
}
export interface Page<T> {
  items: T[]
  nextCursor: string | null
}
export interface Failure {
  code?: string
  message?: string
  detail?: string
  retryable?: boolean
}
export type Job = 'QUEUED' | 'RUNNING' | 'READY' | 'FAILED'
export type ReviewStatus = Job | 'NO_UPLOADS' | 'WAITING_FOR_CHECKLIST' | 'NOT_REQUESTED'
export interface Candidate {
  noticeNumber: string
  officialRevision?: string
}
export type ImportOutcome = 'TRACKED' | 'ALREADY_TRACKED' | 'SKIPPED_ENDED' | 'UNVERIFIED' | 'FAILED'
export interface ImportItem {
  noticeNumber: string
  observedRevision?: string | null
  confirmedRevision?: string | null
  collectedRevision?: string | null
  officialRevision?: string | null
  outcome: ImportOutcome
  trackedNoticeId?: string | null
  reasonCode?: string | null
}
export interface ImportResult {
  importId: string
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIAL_FAILED' | 'FAILED'
  items: ImportItem[] | null
  failure?: Failure | null
}
export interface Attachment {
  documentKind?: string | null
  sourceSequence?: number | null
  id: string
  fileName: string
  sourceUrl?: string | null
}
export interface Version {
  id: string
  versionNumber: number
  officialRevision: string | null
  title: string
  bidDeadlineAt: string | null
  noticeKind?: string | null
  noticeAgency?: string | null
  demandAgency?: string | null
  publishedAt?: string | null
  sourceUrl?: string | null
  collectedAt?: string | null
  attachments?: Attachment[]
}
export interface Tracked {
  trackedNoticeId: string
  noticeNumber: string
  trackedAt: string
  status: 'ACTIVE' | 'ENDED' | 'UNKNOWN'
  latestVersion: Version | null
  collectionStatus?: Job
  collectionFailure?: Failure | null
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
  status: 'SATISFIED' | 'NEEDS_UPDATE' | 'MISSING' | 'NEEDS_CONFIRMATION' | 'CHECK'
  reason: string
  nextAction: string | null
  noticeEvidence: NoticeProof[]
  documentEvidence: FileProof[]
}
export interface StartReviewResponse {
  reviewId: string
  noticeVersionId: string
  checklistId: string
  status: Job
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
        category:
          | 'DOCUMENT'
          | 'REQUIREMENT'
          | 'ELIGIBILITY'
          | 'DEADLINE'
          | 'RESUBMISSION'
          | 'GENERAL'
          | 'ATTACHMENT'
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
export type NotificationType =
  | 'CHECKLIST_READY'
  | 'CHECKLIST_FAILED'
  | 'REVISION_READY'
  | 'REVISION_FAILED'
  | 'REVIEW_READY'
  | 'AUTO_REVIEW_READY'
  | 'AUTO_REVIEW_ACTION_REQUIRED'
  | 'REVIEW_FAILED'
  | 'COLLECTION_FAILED'
  | 'DEADLINE_APPROACHING'
export type NotificationTargetTab = 'CHECKLIST' | 'CHANGES' | 'DOCUMENTS' | 'SUBMISSION'
export type EmailStatus =
  | 'WAITING_APPROVAL'
  | 'REJECTED'
  | 'CANCELLED'
  | 'PENDING'
  | 'SENDING'
  | 'SENT'
  | 'FAILED'
  | 'SKIPPED'
export type EmailAction = 'APPROVE' | 'REJECT' | 'CANCEL'
export interface NotificationEmail {
  status: EmailStatus
  maskedRecipient: string
  subject: string
  textBody: string
  noticeVersionId: string
  officialRevision: string | null
  reviewId: string
  updatedAt: string
  cancelUntil: string | null
  allowedActions: EmailAction[]
  revision: number
  simulated: boolean
  reasonCode: string | null
}
export interface NotificationDto {
  emailStatus?: EmailStatus | null
  id: string
  type: NotificationType
  title: string
  body: string
  trackedNoticeId: string | null
  noticeVersionId: string | null
  changeId: string | null
  reviewId: string | null
  targetTab: NotificationTargetTab
  read: boolean
  readAt: string | null
  createdAt: string
}
export interface NotificationPage {
  items: NotificationDto[]
  unreadCount: number
  nextCursor: string | null
}
export interface UnreadCountResponse {
  unreadCount: number
  latestNotificationId: string | null
}
export interface MarkAllReadResponse {
  updatedCount: number
  readAt: string
}
