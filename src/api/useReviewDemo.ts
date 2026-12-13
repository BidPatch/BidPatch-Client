import { useEffect, useState } from 'react'
import { ApiError, createClient } from './client.ts'
import { reviewDemoBase, reviewDemoView, shouldRetryReviewPoll } from './reviewDemo.ts'
import type { ReviewDemoScenario } from './types.ts'

const scenarioKey = 'bidpatch.review-demo-scenario'

export function useReviewDemo() {
  const [request, setRequest] = useState<{
    scenario: ReviewDemoScenario
    start: boolean
    retryAttemptId?: string
  }>(() => ({
    scenario:
      reviewDemoBase && sessionStorage.getItem(scenarioKey) === 'unreadable' ? 'unreadable' : 'example',
    start: false,
  }))
  const [snapshot, setSnapshot] = useState<ReturnType<typeof reviewDemoView>>()
  const [retry, setRetry] = useState<{ scenario: ReviewDemoScenario; attemptId: string }>()
  const [fetching, setFetching] = useState(Boolean(reviewDemoBase))
  const [error, setError] = useState('')

  useEffect(() => {
    if (!reviewDemoBase) return
    const controller = new AbortController()
    const client = createClient(reviewDemoBase, undefined, controller.signal)
    let timer: number | undefined
    let retries = 0
    const schedulePoll = () => {
      timer = window.setTimeout(() => void load(false, true), 2000)
    }
    async function load(start: boolean, polling = false) {
      let received = false
      try {
        const response = await client.demoReview(request.scenario, start, request.retryAttemptId)
        received = true
        if (controller.signal.aborted) return
        const view = reviewDemoView(response)
        retries = 0
        setError('')
        setSnapshot(view)
        setRetry(
          view?.phase === 'FAILED' && response.retryAttemptId
            ? { scenario: request.scenario, attemptId: response.retryAttemptId }
            : undefined,
        )
        if (view?.phase === 'QUEUED' || view?.phase === 'RUNNING') {
          schedulePoll()
        }
      } catch (err) {
        if (controller.signal.aborted) return
        if (polling && !received && shouldRetryReviewPoll(err, retries)) {
          retries += 1
          schedulePoll()
          return
        }
        setError(err instanceof ApiError ? err.message : '예제 검토 응답을 확인하지 못했습니다.')
      } finally {
        if (!controller.signal.aborted) setFetching(false)
      }
    }
    void load(request.start)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [request])

  function start(scenario: ReviewDemoScenario) {
    sessionStorage.setItem(scenarioKey, scenario)
    setSnapshot(undefined)
    setFetching(true)
    setError('')
    setRetry(undefined)
    setRequest({ scenario, start: true, retryAttemptId: retry?.scenario === scenario ? retry.attemptId : undefined })
  }

  const pending = snapshot?.phase === 'QUEUED' || snapshot?.phase === 'RUNNING'
  return { snapshot, busy: fetching || (pending && !error), error, start }
}
