import type { Item, Notice } from '../model.ts'

export function previousVersionId(notice: Notice) {
  if (!notice.versionId || notice.version < 2) return
  const candidates = new Set(
    [...(notice.comparisons ?? []), ...notice.changes]
      .filter((row) => row.toVersionId === notice.versionId && row.fromVersionId)
      .map((row) => row.fromVersionId),
  )
  const adjacent = notice.versions?.filter((v) => v.versionNumber === notice.version - 1) ?? []
  if (candidates.size > 1 || adjacent.length > 1) return
  const id = candidates.values().next().value ?? adjacent[0]?.id
  if (!id || id === notice.versionId || (adjacent.length && adjacent[0].id !== id)) return
  return id
}

export function readyForImpact(notice: Notice) {
  return (
    notice.phase === 'READY' &&
    !notice.refreshFailed &&
    (!notice.checklistStatus || notice.checklistStatus === 'READY') &&
    !notice.unavailable?.some((key) => key === '검토 결과' || key === '체크리스트')
  )
}

function compareFiles(before?: string[], after?: string[]): 'unknown' | 'same' | 'different' {
  if (!before?.length || !after?.length || before.some((id) => !id) || after.some((id) => !id))
    return 'unknown'
  const a = new Set(before)
  const b = new Set(after)
  return a.size === b.size && [...a].every((id) => b.has(id)) ? 'same' : 'different'
}

function uniqueItems(items: Item[]) {
  const index = new Map<string, Item | undefined>()
  for (const item of items) index.set(item.id, index.has(item.id) ? undefined : item)
  return index
}

export function revisionImpact(previous: Notice, current: Notice) {
  if (
    !readyForImpact(previous) ||
    !readyForImpact(current) ||
    previous.id !== current.id ||
    previous.version !== current.version - 1 ||
    !previous.versionId ||
    previous.versionId !== previousVersionId(current)
  )
    return

  const before = uniqueItems(previous.items)
  const after = uniqueItems(current.items)
  const demo =
    'snapshots' in current &&
    current.versionId === current.id + '-v' + current.version &&
    previous.versionId === previous.id + '-v' + previous.version &&
    !current.changes.some((c) => c.changeId)

  // Check both directions so a split or merge cannot become several apparent one-to-one changes.
  const successors = new Map<string, string | null>()
  const predecessors = new Map<string, string | null>()
  function link(oldId: string, newId: string) {
    if (oldId)
      successors.set(oldId, !successors.has(oldId) || successors.get(oldId) === newId ? newId : null)
    if (newId)
      predecessors.set(
        newId,
        !predecessors.has(newId) || predecessors.get(newId) === oldId ? oldId : null,
      )
  }
  for (const item of current.items) {
    if (item.previousItemId) link(item.previousItemId, item.id)
    else if (demo && before.has(item.id)) link(item.id, item.id)
  }
  for (const change of current.changes) {
    if (change.fromVersionId !== previous.versionId || change.toVersionId !== current.versionId) continue
    const oldIds = change.beforeIds ?? []
    const newIds = change.afterIds ?? []
    if (oldIds.length === 1 && newIds.length === 1) link(oldIds[0], newIds[0])
    else {
      for (const id of oldIds) successors.set(id, null)
      for (const id of newIds) predecessors.set(id, null)
    }
  }

  const pairs = []
  for (const [id, item] of after) {
    const oldId = predecessors.get(id)
    if (!oldId || successors.get(oldId) !== id) continue
    const old = before.get(oldId)
    if (old && item && !old.unreviewed && !item.unreviewed) pairs.push({ before: old, after: item })
  }
  return {
    files: compareFiles(previous.reviewDocumentIds, current.reviewDocumentIds),
    compared: pairs.length,
    changed: pairs.filter((pair) => pair.before.status !== pair.after.status),
    excludedBefore: previous.items.length - pairs.length,
    excludedAfter: current.items.length - pairs.length,
  }
}
