import type { Change, Doc, Evidence, Item, Notice } from '../model.ts'
import { ApiError, type Client } from './client.ts'
import type {
  Checklist,
  Comparison,
  DocumentDto,
  Failure,
  NoticeProof,
  Review,
  Submissions,
  Tracked,
  Version,
} from './types.ts'

const categories = {
  REQUIREMENT: '요건 변경',
  ELIGIBILITY: '자격 변경',
  DEADLINE: '마감 변경',
  DOCUMENT: '첨부 변경',
  ATTACHMENT: '첨부 변경',
  RESUBMISSION: '재제출 안내',
  GENERAL: '일반 변경',
} as const

function safeLink(value?: string | null) {
  if (!value || !URL.canParse(value)) return null
  const url = new URL(value)
  return ['https:', 'http:'].includes(url.protocol) ? url.href : null
}
const emptyEvidence: Evidence = { file: '근거 미제공', location: '', excerpt: '' }

function failureText(failure?: Failure | null) {
  return failure?.detail ?? failure?.message
}

export function summary(row: Tracked): Notice {
  const version = row.latestVersion
  return {
    id: row.trackedNoticeId,
    title: version?.title || row.noticeNumber,
    number: row.noticeNumber,
    status: row.status,
    agency: version?.noticeAgency || '기관 미확인',
    revision: version?.officialRevision ?? null,
    version: version?.versionNumber ?? 0,
    versionId: version?.id,
    versions: version ? [version] : undefined,
    previousRevision: null,
    deadline: version?.bidDeadlineAt ?? null,
    demandAgency: version?.demandAgency,
    sourceUrl: safeLink(version?.sourceUrl),
    attachments: version?.attachments?.map((a) => ({ ...a, sourceUrl: safeLink(a.sourceUrl) })),
    collectionStatus: row.collectionStatus,
    failure: failureText(row.collectionFailure),
    phase: row.collectionStatus === 'FAILED'
      ? 'FAILED'
      : row.collectionStatus === 'READY' && version
        ? 'WAITING_FOR_CHECKLIST'
        : 'COLLECTING',
    documentLoadState: 'LOADING',
    documents: [],
    changes: [],
    items: [],
    units: [],
  }
}

function documentsFor(
  files: DocumentDto[],
  review: Review,
  retired: Set<string>,
  historical: boolean,
): Doc[] {
  const superseded = new Set(files.map((file) => file.replacesDocumentId))
  // Deleted replacements disappear from the list. Remember retired IDs even after deletion.
  for (const file of files) if (file.replacesDocumentId) retired.add(file.replacesDocumentId)
  const reviewed = review.result && new Set(review.result.documentIds)
  return files.map((file) => ({
    id: file.id,
    name: file.fileName,
    uploadedAt: file.uploadedAt,
    size: file.sizeBytes,
    replacesDocumentId: file.replacesDocumentId ?? undefined,
    current:
      !superseded.has(file.id) &&
      !retired.has(file.id) &&
      (file.isCurrent ??
        (historical ? true : review.status !== 'NO_UPLOADS' && (!reviewed || reviewed.has(file.id)))),
  }))
}

export function mergeItems(
  check: Checklist,
  review: Review,
  docs: Doc[],
  proof: (p: NoticeProof) => Evidence,
): Item[] {
  const result = review.result
  if (check.status !== 'READY') return []
  if (
    !check.checklist ||
    check.checklist.noticeVersionId !== check.noticeVersionId ||
    (review.status === 'READY' &&
      (!result ||
        result.checklistId !== check.checklist.id ||
        result.noticeVersionId !== check.noticeVersionId))
  ) {
    throw new ApiError(502)
  }
  const findings = new Map(
    review.status === 'READY' ? result?.items.map((item) => [item.checklistItemId, item]) : [],
  )
  return check.checklist.items.map(
    ({ id, title, evidence, previousItemId, ...requirement }) => {
      const finding = findings.get(id)
      const noticeEvidenceList = (
        finding?.noticeEvidence?.length ? finding.noticeEvidence : evidence
      ).map(proof)
      const documentEvidenceList = (finding?.documentEvidence ?? []).map((p) => ({
        ...p,
        file: docs.find((d) => d.id === p.documentId)?.name ?? '서류 ' + p.documentId,
      }))
      return {
        id,
        title,
        previousItemId,
        requirement: { ...requirement, requiredDocuments: requirement.requiredDocuments ?? [] },
        unreviewed: !finding,
        status:
          finding?.status === 'SATISFIED'
            ? 'MET'
            : finding?.status === 'NEEDS_UPDATE' || finding?.status === 'MISSING'
              ? finding.status
              : 'CHECK',
        reason: finding?.reason ?? '이 요건에 대한 검토 결과가 없습니다.',
        nextAction:
          finding?.nextAction ??
          (finding?.status === 'SATISFIED' ? '별도 보완 조치가 필요하지 않습니다.' : '제출 요건 확인'),
        noticeEvidence: noticeEvidenceList[0] ?? emptyEvidence,
        documentEvidence: documentEvidenceList[0],
        noticeEvidenceList,
        documentEvidenceList,
      }
    },
  )
}

function mapChanges(rows: Comparison[], proof: (p: NoticeProof) => Evidence): Change[] {
  return rows.flatMap((row) =>
    (row.changes ?? []).map((change, index) => {
      const beforeList = change.beforeEvidence.map(proof)
      const afterList = change.afterEvidence.map(proof)
      return {
        id: row.changeId + '-' + index,
        changeId: row.changeId,
        detectedAt: row.detectedAt,
        fromVersionId: row.fromVersionId,
        toVersionId: row.toVersionId,
        category: categories[change.category] ?? '일반 변경',
        summary: change.summary,
        beforeList,
        afterList,
        before: beforeList[0] ?? emptyEvidence,
        after: afterList[0] ?? emptyEvidence,
        itemId: change.checklistItemIds.after[0],
        beforeIds: change.checklistItemIds.before,
        afterIds: change.checklistItemIds.after,
      }
    }),
  )
}

// A tab can stay open through a correction. Check the latest version before each
// write (including manual retries) and never silently move the mark to a new one.
export async function saveSubmission(
  client: Pick<Client, 'submissions' | 'mark'>,
  id: string,
  versionId: string,
  revision: string,
  code: string,
  submitted: boolean,
) {
  const current = await client.submissions(id)
  if (
    current.noticeVersionId !== versionId ||
    current.officialRevision !== revision ||
    current.checklistStatus !== 'READY' ||
    !current.items.some((item) => item.unitCode === code)
  ) throw new ApiError(409, 'SUBMISSION_CHANGED')

  const saved = await client.mark(id, code, versionId, submitted)
  if (
    saved?.noticeVersionId !== versionId ||
    saved.officialRevision !== revision ||
    saved.item?.unitCode !== code ||
    saved.item.markedSubmitted !== submitted
  ) throw new ApiError(409, 'SUBMISSION_CHANGED')
}

export function submissionUnits(data: Submissions, version: Version) {
  if (!version.officialRevision || data.checklistStatus !== 'READY') return []
  if (data.noticeVersionId !== version.id || data.officialRevision !== version.officialRevision)
    throw new ApiError(502)
  return data.items.map((item) => ({
    code: item.unitCode,
    label: item.label,
    applicability: item.applicability,
    markedAt: item.markedSubmitted ? item.markedAt : null,
  }))
}

// The live list can still show deadlines and independent results during an outage.
// Explicit historical reads keep the strict error and version checks.
export function loadCurrentNotice(client: Client, id: string, retired: Set<string>) {
  return readNotice(client, id, retired, true)
}

export function loadNotice(
  client: Client,
  id: string,
  retired: Set<string>,
  versionId?: string,
  reviewId?: string,
): Promise<Notice> {
  return readNotice(client, id, retired, false, versionId, reviewId)
}

async function readNotice(
  client: Client,
  id: string,
  retired: Set<string>,
  partial: boolean,
  versionId?: string,
  reviewId?: string,
  retryDocumentRace = true,
): Promise<Notice> {
  const row = await client.detail(id)
  if (row.trackedNoticeId !== id) throw new ApiError(502)
  const latest = row.latestVersion
  const collectionIncomplete = !!row.collectionStatus && row.collectionStatus !== 'READY'
  if (!latest) {
    if (versionId || reviewId) throw new ApiError(404)
    return summary(row)
  }
  const selectedId = versionId ?? latest.id
  if (collectionIncomplete && reviewId) throw new ApiError(404)
  if (collectionIncomplete && selectedId === latest.id) return summary(row)
  const historical = selectedId !== latest.id || !!reviewId
  const unavailable = new Map<string, number>()
  async function read<T>(name: string, request: Promise<T>, allow404 = true): Promise<T | null> {
    try {
      return await request
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      const status = error.status
      const optional = partial && (status === 0 || status === 408 || status === 429 || status >= 500)
      if (!optional && !(status === 404 && (allow404 || partial))) throw error
      if (partial) unavailable.set(name, status)
      return null
    }
  }
  const [history, check] = await Promise.all([
    read('공고 이력', client.versions(id), false),
    collectionIncomplete
      ? null
      : read('체크리스트', client.checklist(id, selectedId), !reviewId),
  ])
  const versions = history ?? []
  const version = selectedId === latest.id ? latest : versions.find((v) => v.id === selectedId)
  if (!version) throw new ApiError(404)
  const snapshot = {
    ...summary({ ...row, latestVersion: version }),
    historical,
    reviewId,
    versions: [latest, ...versions.filter((v) => v.id !== latest.id)],
    previousRevision:
      versions.find((v) => v.versionNumber === version.versionNumber - 1)?.officialRevision ?? null,
  }
  if (collectionIncomplete) return snapshot
  if (check && check.noticeVersionId !== selectedId) throw new ApiError(502)
  const [reviewResponse, files, changeRows, submissions] = await Promise.all([
    check ? read('검토 결과', client.review(id, selectedId, reviewId), !reviewId) : null,
    client.documents ? read('검토 서류', client.documents(id)) : null,
    check || partial ? read('정정 내역', client.changes(id, historical ? selectedId : undefined)) : [],
    check ? read('제출 상태', client.submissions(id, selectedId)) : null,
  ])
  // Only a missing review and a successfully loaded, empty file list imply no uploads.
  const noUploads = !partial || (unavailable.get('검토 결과') === 404 && files?.length === 0)
  let review: Review = reviewResponse ?? {
    noticeVersionId: selectedId,
    status: check?.status !== 'READY' ? 'WAITING_FOR_CHECKLIST' : noUploads ? 'NO_UPLOADS' : 'FAILED',
    result: null,
    history: [],
    nextCursor: null,
    failure: null,
  }
  if (review.noticeVersionId !== selectedId || (reviewId && review.result && review.result.id !== reviewId))
    throw new ApiError(502)
  const docs = documentsFor(files ?? [], review, retired, historical)
  // A replacement can land between the two GETs. Never present the old findings
  // as the review of the new files. Historical reviews keep their pinned set.
  if (!historical && files && review.status === 'READY' && review.result) {
    const currentIds = new Set(docs.filter((doc) => doc.current).map((doc) => doc.id))
    const reviewed = review.result.documentIds
    if (currentIds.size !== reviewed.length || reviewed.some((id) => !currentIds.has(id))) {
      if (retryDocumentRace) return readNotice(client, id, retired, partial, versionId, reviewId, false)
      unavailable.set('검토 결과', 409)
      review = {
        ...review, status: 'FAILED', result: null,
        failure: { message: '현재 서류와 검토한 서류가 달라요. 새로고침으로 최신 결과를 확인하세요.' },
      }
    }
  }
  function proof(p: NoticeProof): Evidence {
    const source =
      p.noticeVersionId === latest?.id ? latest : versions.find((v) => v.id === p.noticeVersionId)
    const attachment = source?.attachments?.find((a) => a.id === p.attachmentId)
    return {
      ...p,
      attachmentId: p.attachmentId ?? undefined,
      file: attachment?.fileName ?? (p.attachmentId ? '첨부 ' + p.attachmentId : '공고 원문'),
    }
  }
  const comparisons = changeRows ?? []
  const comparison = comparisons.find((row) => row.toVersionId === version.id)
  const completed = check?.status === 'READY' && review.status === 'READY' ? review.result : null
  const checklistError = unavailable.get('체크리스트')
  const checklistStatus = checklistError !== undefined && checklistError !== 404 ? 'FAILED' : check?.status
  return {
    ...snapshot,
    phase:
      checklistStatus === 'FAILED'
        ? 'FAILED'
        : checklistStatus === 'READY'
          ? review.status
          : 'WAITING_FOR_CHECKLIST',
    checklistStatus,
    comparisonStatus: comparison?.comparisonStatus ?? (changeRows ? 'READY' : undefined),
    failure: failureText(check?.failure) ?? failureText(review.failure) ?? failureText(comparison?.failure),
    unavailable: [...unavailable.keys()].sort(),
    history: review.history,
    reviewDocumentIds: review.result?.documentIds,
    reviewCompletedAt: completed?.completedAt,
    reviewResultId: completed?.id,
    // Only a complete document response can establish the available upload quota.
    documentLoadState: files?.every((file) => Number.isSafeInteger(file.sizeBytes) && file.sizeBytes >= 0)
      ? 'READY'
      : 'FAILED',
    documents: docs,
    items: check ? mergeItems(check, review, docs, proof) : [],
    comparisons: comparisons.map(
      ({ changeId, fromVersionId, toVersionId, detectedAt, comparisonStatus }) => ({
        changeId, fromVersionId, toVersionId, detectedAt, comparisonStatus,
      }),
    ),
    changes: mapChanges(comparisons, proof),
    units: check?.status === 'READY' && submissions ? submissionUnits(submissions, version) : [],
  }
}

export function inProgress(n: Notice) {
  if (n.refreshFailed) return false
  const pending = (s?: string) => s === 'RUNNING' || s === 'QUEUED'
  return (
    n.phase === 'COLLECTING' ||
    n.phase === 'WAITING_FOR_CHECKLIST' ||
    pending(n.phase) ||
    pending(n.comparisonStatus) ||
    n.comparisons?.some((row) => pending(row.comparisonStatus)) ||
    pending(n.checklistStatus)
  )
}
