// API fixtures only. Spring tests measure actual scheduling and delivery counts.
export const reminderEmail = {
  id: 'notification-1', type: 'AUTO_REVIEW_ACTION_REQUIRED', title: '정정 후 서류 보완이 필요합니다',
  body: '검증용 용역 · 보완 필요 1건', trackedNoticeId: 'tr', noticeVersionId: 'nv2',
  reviewId: 'rev', changeId: null, targetTab: 'CHECKLIST', read: false, readAt: null,
  createdAt: '2026-12-18T05:55:00Z', emailStatus: 'WAITING_APPROVAL',
}

export const preview = {
  status: 'WAITING_APPROVAL', maskedRecipient: 'u***@example.com', subject: '실적증명서를 확인하세요',
  textBody: '실적증명서 1건 추가\n<자료 확인>', noticeVersionId: 'nv2', officialRevision: '001',
  reviewId: 'rev', updatedAt: '2026-12-18T05:55:00Z', revision: 0, simulated: true,
  cancelUntil: null, allowedActions: ['APPROVE', 'REJECT'], reasonCode: null,
}

export const pending = {
  ...preview, status: 'PENDING', revision: 1, allowedActions: ['CANCEL'],
  cancelUntil: '2026-12-18T05:55:30Z',
}
