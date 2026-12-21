// API fixtures only. Spring tests measure actual scheduling and delivery counts.
export const reminderEmail = {
  id: 'notification-1', type: 'AUTO_REVIEW_ACTION_REQUIRED', title: '정정 후 서류 보완이 필요합니다',
  body: '검증용 용역 · 보완 필요 1건', trackedNoticeId: 'tr', noticeVersionId: 'nv2',
  reviewId: 'rev', changeId: null, targetTab: 'CHECKLIST', read: false, readAt: null,
  createdAt: '2026-12-18T05:55:00Z',
}
