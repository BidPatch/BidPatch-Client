import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Minus, Plus, Search, X } from 'lucide-react'
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist'
import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { DetailProps, PreviewTarget } from '../model'
import { saveFile } from '../api/useServer'
import { evidencePage, matchingRuns, normalizeText } from './pdfText'
import styles from './PdfDialog.module.css'

interface Props {
  target: PreviewTarget
  read: NonNullable<DetailProps['readPdf']>
  close: () => void
}

export default function PdfDialog({ target, read, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [file, setFile] = useState<Blob>()
  const [failed, setFailed] = useState(false)
  // Freeze the selected version and file while the rest of the notice polls for updates.
  const [source] = useState(() => ({ read, target }))
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    const controller = new AbortController()
    const { signal } = controller
    let task: PDFDocumentLoadingTask | undefined
    async function load() {
      const resources = new URL(
        import.meta.env.DEV ? './node_modules/pdfjs-dist/' : './pdfjs/',
        document.baseURI,
      )

      const [lib, blob] = await Promise.all([import('pdfjs-dist'), source.read(source.target, signal)])
      if (signal.aborted) return
      setFile(blob)
      const data = await blob.arrayBuffer()
      if (signal.aborted) return
      lib.GlobalWorkerOptions.workerSrc = workerUrl
      task = lib.getDocument({
        data,
        cMapUrl: resources.href + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: resources.href + 'standard_fonts/',
        wasmUrl: resources.href + 'wasm/',
      })
      const result = await task.promise
      if (!signal.aborted) setPdf(result)
    }
    void load().catch(() => {
      if (!signal.aborted) setFailed(true)
    })
    return () => {
      controller.abort()
      void task?.destroy()
      element.close()
    }
  }, [source])
  return (
    <dialog className={styles.dialog} ref={dialog} aria-label="PDF 미리보기" onCancel={close}>
      <header>
        <strong>{target.name}</strong>
        {file && (
          <button aria-label="PDF 다운로드" onClick={() => saveFile(file, target.name)}>
            <Download size={18} />
          </button>
        )}
        <button aria-label="미리보기 닫기" onClick={close}>
          <X size={20} />
        </button>
      </header>
      {pdf ? (
        <Viewer pdf={pdf} target={target} />
      ) : (
        <p role="status">
          {failed
            ? 'PDF를 열 수 없어요. 원본 파일을 내려받아 확인해 주세요.'
            : 'PDF를 불러오는 중이에요.'}
        </p>
      )}
    </dialog>
  )
}

function Viewer({ pdf, target }: { pdf: PDFDocumentProxy; target: PreviewTarget }) {
  const hint = evidencePage(target.location)
  const [page, setPage] = useState(hint <= pdf.numPages ? hint : 1)
  const [zoom, setZoom] = useState(100)
  const [query, setQuery] = useState(target.excerpt ?? '')
  const [searching, setSearching] = useState(false)
  const [message, setMessage] = useState('')
  const searchId = useRef(0)
  useEffect(
    () => () => {
      searchId.current++
    },
    [],
  )
  function resetSearch() {
    searchId.current++
    setSearching(false)
    setMessage('')
  }
  function jump(value: number) {
    resetSearch()
    if (Number.isInteger(value) && value > 0 && value <= pdf.numPages) setPage(value)
  }
  async function findNext() {
    const needle = normalizeText(query)
    if (!needle || searching) return
    const id = ++searchId.current
    setSearching(true)
    setMessage('')
    try {
      for (let i = 1; i <= pdf.numPages; i++) {
        const n = ((page - 1 + i) % pdf.numPages) + 1
        const candidate = await pdf.getPage(n)
        if (id !== searchId.current) return
        const text = await candidate.getTextContent()
        if (id !== searchId.current) return
        if (
          normalizeText(text.items.map((item) => ('str' in item ? item.str : '')).join('')).includes(
            needle,
          )
        ) {
          setPage(n)
          setMessage(n === page ? '현재 쪽에만 일치하는 문구가 있어요.' : n + '쪽에서 찾았어요.')
          return
        }
      }
      setMessage('일치하는 문구가 없어요. 스캔한 이미지는 검색되지 않을 수 있어요.')
    } catch {
      if (id === searchId.current) setMessage('검색을 완료할 수 없어요.')
    } finally {
      if (id === searchId.current) setSearching(false)
    }
  }
  return (
    <>
      <div className={styles.tools}>
        <div>
          <button aria-label="이전 쪽" disabled={page === 1} onClick={() => jump(page - 1)}>
            <ChevronLeft size={18} />
          </button>
          <input
            type="number"
            aria-label="쪽 번호"
            min={1}
            max={pdf.numPages}
            key={page}
            defaultValue={page}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
            onBlur={(event) => {
              jump(event.currentTarget.valueAsNumber)
              event.currentTarget.value = String(page)
            }}
          />
          / {pdf.numPages}
          <button aria-label="다음 쪽" disabled={page === pdf.numPages} onClick={() => jump(page + 1)}>
            <ChevronRight size={18} />
          </button>
        </div>
        <div>
          <button aria-label="축소" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>
            <Minus size={16} />
          </button>
          <button aria-label="폭에 맞추기" onClick={() => setZoom(100)}>
            {zoom}%
          </button>
          <button aria-label="확대" disabled={zoom >= 300} onClick={() => setZoom(zoom + 25)}>
            <Plus size={16} />
          </button>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void findNext()
          }}
        >
          <Search size={16} />
          <input
            type="search"
            aria-label="PDF 문구 검색"
            placeholder="PDF 문구 검색"
            value={query}
            onChange={(event) => {
              resetSearch()
              setQuery(event.target.value)
            }}
          />
          <button disabled={!normalizeText(query) || searching}>다음 찾기</button>
        </form>
      </div>
      {(message || searching || target.location) && (
        <p role="status">
          {searching ? '문구를 찾고 있어요…' : message || '근거 위치 · ' + target.location}
        </p>
      )}
      <Sheet key={page} pdf={pdf} page={page} zoom={zoom} query={query} />
    </>
  )
}

function Sheet({
  pdf,
  page,
  zoom,
  query,
}: {
  pdf: PDFDocumentProxy
  page: number
  zoom: number
  query: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const [runs, setRuns] = useState<
    Array<{ str: string; left: string; top: string; width: string; height: string }>
  >([])
  useEffect(() => {
    let stopped = false
    let task: RenderTask | undefined
    async function paint() {
      const sheet = await pdf.getPage(page)
      if (stopped) return
      const base = sheet.getViewport({ scale: 1 })
      const scale = Math.min(
        2200 / base.width,
        5500 / base.height,
        Math.sqrt(8_000_000 / (base.width * base.height)),
      )
      const viewport = sheet.getViewport({ scale })
      const surface = canvas.current!
      surface.width = viewport.width
      surface.height = viewport.height
      task = sheet.render({ canvas: surface, viewport })
      await task.promise
      if (stopped) return
      setReady(true)
      const text = await sheet.getTextContent().catch(() => undefined)
      if (!text || stopped) return
      setRuns(
        text.items
          .filter((item): item is TextItem => 'str' in item && !!item.str)
          .map((item) => {
            const [, , , , x, y] = item.transform
            const [a, b] = viewport.convertToViewportPoint(x, y - item.height * 0.2)
            const [c, d] = viewport.convertToViewportPoint(x + item.width, y + item.height * 0.86)
            return {
              str: item.str,
              left: (Math.min(a, c) / viewport.width) * 100 + '%',
              top: (Math.min(b, d) / viewport.height) * 100 + '%',
              width: (Math.abs(a - c) / viewport.width) * 100 + '%',
              height: (Math.abs(b - d) / viewport.height) * 100 + '%',
            }
          }),
      )
    }
    void paint().catch(() => {
      if (!stopped) setFailed(true)
    })
    return () => {
      stopped = true
      task?.cancel()
    }
  }, [pdf, page])
  const hits = matchingRuns(
    runs.map((r) => r.str),
    query,
  )
  return (
    <div className={styles.stage}>
      {!ready && (
        <p role="status">
          {failed ? '이 쪽을 표시할 수 없어요. 원본을 확인해 주세요.' : '페이지를 그리는 중이에요.'}
        </p>
      )}
      <div className={styles.paper} style={{ width: zoom + '%' }} hidden={!ready}>
        <canvas ref={canvas} aria-label={page + '쪽'} />
        {Array.from(hits, (i) => {
          const { left, top, width, height } = runs[i]
          return <mark key={i} aria-hidden="true" style={{ left, top, width, height }} />
        })}
      </div>
    </div>
  )
}
