import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, createClient } from '../src/api/client.ts'
import { sendDocument } from '../src/api/documentUpload.ts'

const request = {
  id: 'notice',
  key: 'key-1',
  file: new File(['%PDF-1.7 proof'], '실적.pdf'),
  replacesId: 'prior',
}

// Drive the real multipart client, including its AbortSignal wiring, without a server.
function transport(t) {
  const requests = []
  class Xhr {
    upload = {}
    headers = new Headers()
    open(method, url) { this.method = method; this.url = url }
    setRequestHeader(name, value) { this.headers.set(name, value) }
    getResponseHeader() { return null }
    send(body) { this.body = body; requests.push(this) }
    abort() { this.aborted = true; this.onabort(); this.onloadend() }
    finish(status, body) {
      this.status = status
      this.responseText = JSON.stringify(body)
      this.onload()
      this.onloadend()
    }
  }
  globalThis.window = globalThis
  globalThis.XMLHttpRequest = Xhr
  t.after(() => {
    for (const xhr of requests) xhr.onloadend()
    delete globalThis.XMLHttpRequest
    delete globalThis.window
  })
  return requests
}

test('전송 완료 이벤트가 오면 이전 취소 핸들러도 서버 응답을 끊지 못한다', async (t) => {
  const requests = transport(t)
  for (const computable of [true, false]) {
    const events = []
    const sent = sendDocument(createClient('/api'), request, (event) => events.push(event))
    const xhr = requests.at(-1)
    xhr.upload.onprogress({ lengthComputable: computable, loaded: 5, total: 5 })
    if (computable) assert.equal(events.at(-1).phase, 'CONFIRMING')
    xhr.upload.onload()
    events[0].cancel()
    assert.ok(!xhr.aborted)
    xhr.finish(201, { document: { id: 'saved' } })
    assert.equal(await sent, undefined)
    assert.deepEqual(events.map((e) => e.phase), ['UPLOADING', 'CONFIRMING', 'SYNCING'])
  }
})

test('전송 도중 취소하면 재전송하지 않고 명시적으로 다시 시도할 때만 원본과 키를 재사용한다', async (t) => {
  const requests = transport(t)
  const client = createClient('/api')
  let event
  const sent = sendDocument(client, request, (e) => { event = e })
  requests[0].upload.onprogress({ lengthComputable: true, loaded: 1, total: 4 })
  assert.equal(event.percent, 25)
  event.cancel()
  const pending = await sent
  assert.equal(pending.cancelled, true)
  assert.equal(pending.request, request)
  assert.equal(requests.length, 1)
  const retry = sendDocument(client, pending.request, () => {})
  assert.equal(requests.length, 2)
  for (const xhr of requests) {
    assert.equal(xhr.url, '/api/tracked-notices/notice/documents')
    assert.equal(xhr.headers.get('Idempotency-Key'), request.key)
    assert.equal(xhr.body.get('file'), request.file)
    assert.equal(xhr.body.get('replacesDocumentId'), request.replacesId)
  }
  requests[1].finish(200, { document: { id: 'saved' } })
  assert.equal(await retry, undefined)
})

test('통신 실패, 시간 초과, 서버 장애, 잘못된 응답은 저장 결과 미확인으로 남긴다', async () => {
  for (const status of [0, 408, 500, 502, 503, 504, 200]) {
    const client = { upload: async () => {
      if (status === 200) return {}
      throw new ApiError(status)
    } }
    const result = await sendDocument(client, request, () => {})
    assert.equal(result.request, request)
    assert.equal(result.cancelled, false)
  }
})

test('교체 대상 충돌이나 용량 거절을 저장 결과 미확인으로 바꾸지 않는다', async () => {
  for (const status of [400, 401, 403, 404, 409, 413, 415, 429]) {
    const client = { upload: async () => { throw new ApiError(status) } }
    await assert.rejects(sendDocument(client, request, () => {}), { status })
  }
})
