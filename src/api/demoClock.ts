// Demo recordings replay past notices. VITE_DEMO_NOW moves the app's notion of "now" to that moment
// (it keeps ticking from there), so deadlines, D-day and the calendar's today match the replayed notice.
// Leave it empty in normal use. Match it to the server's BIDPATCH_DEMO_STATUS_REFERENCE_TIME.
const configured = import.meta.env?.VITE_DEMO_NOW?.trim() ?? ''
const startedAt = Date.now()

export function shiftedNow(reference: string, started: number, current: number): string {
  const base = Date.parse(reference)
  return new Date(reference && Number.isFinite(base) ? base + (current - started) : current).toISOString()
}

export function appNow(): string {
  return shiftedNow(configured, startedAt, Date.now())
}
