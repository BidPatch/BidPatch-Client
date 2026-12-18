import type { Notice, Route, Tab } from '../model.ts'
import type { NotificationDto, NotificationTargetTab, NotificationType } from './types.ts'

const TAB_MAP: Record<NotificationTargetTab, Tab> = {
  CHECKLIST: 'checklist',
  CHANGES: 'changes',
  DOCUMENTS: 'documents',
  SUBMISSION: 'submission',
}

export interface NotificationBadgeMeta {
  label: string
  tone: 'revision' | 'warn' | 'done' | 'fail'
}

export function notificationBadge(type: NotificationType): NotificationBadgeMeta {
  switch (type) {
    case 'REVISION_READY':
      return { label: '정정', tone: 'revision' }
    case 'AUTO_REVIEW_ACTION_REQUIRED':
      return { label: '보완 필요', tone: 'warn' }
    case 'DEADLINE_APPROACHING':
      return { label: '마감 임박', tone: 'warn' }
    case 'CHECKLIST_READY':
      return { label: '체크리스트', tone: 'done' }
    case 'REVIEW_READY':
    case 'AUTO_REVIEW_READY':
      return { label: '검토 완료', tone: 'done' }
    case 'CHECKLIST_FAILED':
    case 'REVISION_FAILED':
    case 'REVIEW_FAILED':
    case 'COLLECTION_FAILED':
      return { label: '실패', tone: 'fail' }
  }
}

export function notificationRoute(item: NotificationDto, notices: Pick<Notice, 'id'>[]): Route {
  if (!item.trackedNoticeId || !notices.some((notice) => notice.id === item.trackedNoticeId)) {
    return { page: 'notices' }
  }
  return {
    page: 'detail',
    id: item.trackedNoticeId,
    tab: TAB_MAP[item.targetTab] ?? 'checklist',
  }
}

export function formatNotificationTime(iso: string): string {
  const timestamp = Date.parse(iso)
  if (Number.isNaN(timestamp)) return ''
  return new Date(timestamp).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Seoul',
  })
}
