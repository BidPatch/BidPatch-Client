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
  DEADLINE: '마감 변경',
  ATTACHMENT: '첨부 변경',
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

function on404<T>(fallback: () => T) {
  return (error: unknown): T => {
    if (!(error instanceof ApiError) || error.status !== 404) throw error
    return fallback()
  }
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
    ({ id, title, evidence, previousItemId: _previous, ...requirement }) => {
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

export async function loadNotice(
  client: Client,
  id: string,
  retired: Set<string>,
  versionId?: string,
  reviewId?: string,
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
  const [versions, check] = await Promise.all([
    client.versions(id),
    collectionIncomplete
      ? null
      : client.checklist(id, selectedId).catch((error: unknown) => {
          if (!(error instanceof ApiError) || error.status !== 404 || reviewId) throw error
          return null
        }),
  ])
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
  if (!check) {
    const files = client.documents ? await client.documents(id).catch(on404(() => [])) : []
    const waitingReview: Review = {
      noticeVersionId: selectedId,
      status: 'WAITING_FOR_CHECKLIST',
      result: null,
      history: [],
      nextCursor: null,
      failure: null,
    }
    return {
      ...snapshot,
      phase: 'WAITING_FOR_CHECKLIST',
      documents: documentsFor(files, waitingReview, retired, historical),
    }
  }
  if (check.noticeVersionId !== selectedId) throw new ApiError(502)

  const fallbackReview = (): Review => ({
    noticeVersionId: selectedId,
    status: check.status === 'READY' ? 'NO_UPLOADS' : 'WAITING_FOR_CHECKLIST',
    result: null,
    history: [],
    nextCursor: null,
    failure: null,
  })
  const fallbackSubmissions = (): Submissions => ({
    noticeVersionId: selectedId,
    officialRevision: version.officialRevision,
    checklistStatus: check.status,
    items: [],
  })
  const [review, files, comparisons, submissions] = await Promise.all([
    reviewId
      ? client.review(id, selectedId, reviewId)
      : client.review(id, selectedId).catch(on404(fallbackReview)),
    client.documents(id).catch(on404(() => [])),
    client.changes(id, historical ? selectedId : undefined).catch(on404(() => [])),
    client.submissions(id, selectedId).catch(on404(fallbackSubmissions)),
  ])
  if (review.noticeVersionId !== selectedId || (reviewId && review.result && review.result.id !== reviewId))
    throw new ApiError(502)
  const docs = documentsFor(files, review, retired, historical)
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
  const comparison = comparisons.find((row) => row.toVersionId === version.id)
  return {
    ...snapshot,
    phase: check.status === 'FAILED' ? 'FAILED' : review.status,
    checklistStatus: check.status,
    comparisonStatus: comparison?.comparisonStatus ?? 'READY',
    failure: failureText(check.failure) ?? failureText(review.failure) ?? failureText(comparison?.failure),
    history: review.history,
    reviewDocumentIds: review.result?.documentIds,
    documents: docs,
    items: mergeItems(check, review, docs, proof),
    changes: mapChanges(comparisons, proof),
    units: check.status === 'READY' ? submissionUnits(submissions, version) : [],
  }
}

export function inProgress(n: Notice) {
  const pending = (s?: string) => s === 'RUNNING' || s === 'QUEUED'
  return (
    n.phase === 'COLLECTING' ||
    n.phase === 'WAITING_FOR_CHECKLIST' ||
    pending(n.phase) ||
    pending(n.comparisonStatus) ||
    pending(n.checklistStatus)
  )
}
