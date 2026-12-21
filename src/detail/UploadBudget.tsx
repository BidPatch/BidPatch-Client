import type { Doc } from '../model'
import { MAX_BYTES, uploadBudget } from './uploadPolicy'
import styles from './UploadBudget.module.css'

interface UploadBudgetProps {
  documents: Doc[] | null
  replacesId?: string
  pending: File | null
}

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const unit = bytes < 1024 * 1024 ? 1024 : 1024 * 1024
  return `${Number((bytes / unit).toFixed(2))} ${unit === 1024 ? 'KiB' : 'MiB'}`
}

export default function UploadBudget({ documents, replacesId, pending }: UploadBudgetProps) {
  const budget = uploadBudget(documents, replacesId)
  if (!budget) return <div role="status" className={styles.budget}>사용 용량 확인 불가</div>
  const { used, target, available } = budget
  const remaining = available - (pending?.size ?? 0)
  return (
    <div className={styles.budget} aria-live="polite" aria-atomic="true">
      <div className={styles.row}>
        <span>
          현재 사용량{' '}
          <strong>
            {size(used)} / {size(MAX_BYTES)}
          </strong>
        </span>
        <span>남은 용량 {size(Math.max(0, MAX_BYTES - used))}</span>
      </div>
      {(target || pending) && (
        <div className={styles.row}>
          {target && <span>교체할 서류 {size(target.size)} 제외</span>}
          {pending && <span>선택한 파일 {size(pending.size)}</span>}
          <strong className={remaining < 0 ? styles.excess : styles.preview}>
            {pending ? (target ? '교체 후' : '추가 후') : '교체 가능'} {size(Math.abs(remaining))}
            {remaining < 0 ? ' 초과' : pending ? ' 남음' : ''}
          </strong>
        </div>
      )}
    </div>
  )
}
