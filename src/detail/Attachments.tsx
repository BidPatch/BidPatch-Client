import { useState } from 'react'
import { ArrowUpRight, ChevronDown, Download, Eye, ListChecks, Paperclip, Search } from 'lucide-react'
import type { Attachment } from '../api/types'
import type { DetailProps, Notice } from '../model'
import styles from './Attachments.module.css'

type Props = Pick<DetailProps, 'notice' | 'attachment' | 'preview'>

function sourceLink(value?: string | null) {
  if (!value || !/^https?:\/\//i.test(value) || !URL.canParse(value)) return
  const url = new URL(value)
  if (!url.username && !url.password) return url.href
}

const kindLabels = new Map([
  ['NOTICE', '공고문'],
  ['RFP', '제안요청서'],
  ['SPECIFICATION', '규격서'],
  ['STATEMENT_OF_WORK', '과업지시서'],
  ['FORM', '서식'],
  ['OTHER', '기타'],
  ['UNKNOWN', '종류 미확인'],
])

function kindLabel(file: Attachment) {
  const kind = file.documentKind?.trim()
  return kind ? (kindLabels.get(kind) ?? kind) : '종류 미확인'
}

function evidenceCounts(notice: Notice) {
  const counts = new Map<string, number>()
  for (const item of notice.items) {
    const ids = new Set<string>()
    for (const proof of item.noticeEvidenceList ?? [item.noticeEvidence]) {
      if (proof.noticeVersionId && proof.noticeVersionId !== notice.versionId) continue
      if (proof.attachmentId) ids.add(proof.attachmentId)
    }
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

export default function Attachments(props: Props) {
  const { id, versionId, attachments } = props.notice
  if (!attachments?.length) return null
  return (
    <details className={styles.panel} key={id + ':' + versionId}>
      <summary>
        <Paperclip size={15} aria-hidden="true" />
        공고 첨부파일 {attachments.length}개
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <AttachmentList {...props} files={attachments} />
    </details>
  )
}

function AttachmentList({ notice, attachment, preview, files }: Props & { files: Attachment[] }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const { versionId } = notice
  const counts = evidenceCounts(notice)
  const kinds = [...new Set(files.map(kindLabel))]
  const searchable = files.length >= 5 || kinds.length > 1
  const filter = kinds.includes(kind) ? kind : ''
  const term = searchable ? query.trim().normalize('NFKC').toLowerCase() : ''
  const results = files
    .filter(
      (file) =>
        (!filter || kindLabel(file) === filter) &&
        file.fileName.normalize('NFKC').toLowerCase().includes(term),
    )
    .sort((a, b) => (a.sourceSequence ?? Infinity) - (b.sourceSequence ?? Infinity))

  return (
    <div className={styles.body}>
      {searchable && (
        <div className={styles.tools}>
          <label>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label="첨부파일 검색"
              placeholder="파일명 검색"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {kinds.length > 1 && (
            <select
              aria-label="첨부파일 종류"
              value={filter}
              onChange={(event) => setKind(event.target.value)}
            >
              <option value="">모든 종류</option>
              {kinds.map((label) => (
                <option key={label}>{label}</option>
              ))}
            </select>
          )}
          <span role="status">
            {results.length} / {files.length}개
          </span>
        </div>
      )}
      {!results.length ? (
        <div className={styles.empty}>
          조건에 맞는 첨부파일이 없습니다.
          <button
            type="button"
            onClick={() => {
              setQuery('')
              setKind('')
            }}
          >
            전체 보기
          </button>
        </div>
      ) : (
        <ul aria-label="공고 첨부파일">
          {results.map((file) => {
            const { id, fileName } = file
            const href = sourceLink(file.sourceUrl)
            const count = counts.get(id)
            const canPreview = preview && /\.pdf$/i.test(fileName.trim())
            return (
              <li key={id}>
                <div className={styles.copy}>
                  <strong>{fileName}</strong>
                  <div className={styles.meta}>
                    <span className={styles.kind}>{kindLabel(file)}</span>
                    {count && (
                      <span className={styles.proof}>
                        <ListChecks size={14} aria-hidden="true" /> 요건 {count}개 근거
                      </span>
                    )}
                  </div>
                </div>
                <div className={styles.actions} role="group" aria-label={fileName}>
                  {href && (
                    <a href={href} target="_blank" rel="noopener noreferrer">
                      원문 <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  )}
                  {versionId && canPreview && (
                    <button
                      type="button"
                      onClick={() => preview({ name: fileName, attachmentId: id, versionId })}
                    >
                      <Eye size={14} aria-hidden="true" /> 미리보기
                    </button>
                  )}
                  {versionId && attachment && (
                    <button type="button" onClick={() => attachment(id, fileName, versionId)}>
                      <Download size={14} aria-hidden="true" /> 다운로드
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
