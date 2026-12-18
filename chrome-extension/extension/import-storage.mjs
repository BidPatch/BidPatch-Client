import { requestCandidates, serializeCandidates } from './candidate-utils.mjs'

const STORAGE_KEY = 'bidpatch.import-state'

// Only the in-memory session store may contain access and refresh tokens.
// Persist the exact original request body and key per user and environment.
export function createImportStorage({ storage, operationStorage, apiBaseUrl, demo, currentSession }) {
  const operationPrefix = `bidpatch.import-operations:${JSON.stringify([demo === true, apiBaseUrl])}:`

  async function loadOperations(session, legacy) {
    if (!session) return []
    const storageKey = operationPrefix + session.user.id
    const operations = (await operationStorage.get(storageKey))[storageKey] ?? []
    if (legacy?.userId !== session.user.id || operations.some(({ key }) => key === legacy.key)) return operations
    const selection = serializeCandidates(requestCandidates(legacy))
    return [{ ...legacy, id: 'previous-import', selectionKey: selection?.selectionKey }, ...operations]
  }

  async function load() {
    const saved = (await storage.get(STORAGE_KEY))[STORAGE_KEY]
    const session = currentSession(saved?.session)
    return { session, legacy: saved?.operation, operations: await loadOperations(session, saved?.operation) }
  }

  async function saveSession(session, legacy) {
    await storage.set({ [STORAGE_KEY]: { session, ...(legacy ? { operation: legacy } : {}) } })
  }

  async function saveOperations(userId, operations) {
    await operationStorage.set({ [operationPrefix + userId]: operations })
  }

  async function updateOperation(state, operation, session = state.session) {
    const operations = state.operations.some(({ id }) => id === operation.id)
      ? state.operations.map((entry) => entry.id === operation.id ? operation : entry)
      : [...state.operations, operation]
    // The POST and its durable job history must never get ahead of the saved request key.
    await saveOperations(operation.userId, operations)
    const legacy = state.legacy?.userId === operation.userId ? undefined : state.legacy
    if (session !== state.session || state.legacy?.userId === operation.userId) {
      await saveSession(session, legacy)
    }
    return { session, legacy, operations }
  }

  async function stillSignedIn(session) {
    const saved = (await storage.get(STORAGE_KEY))[STORAGE_KEY]
    const current = currentSession(saved?.session)
    return current?.sessionId === session.sessionId && current.user.id === session.user.id
  }

  return { load, loadOperations, saveSession, saveOperations, updateOperation, stillSignedIn }
}
