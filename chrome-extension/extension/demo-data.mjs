export const DEMO_API_BASE_URL = 'http://127.0.0.1:8788/api/v1/'

export const DEMO_ACCOUNT = Object.freeze({
  id: 'demo-user',
  name: 'BidPatch 시연 계정',
  email: 'demo@bidpatch.example',
  password: 'BidPatchDemo123!',
})

export const DEMO_CANDIDATES = Object.freeze([
  Object.freeze({
    noticeNumber: 'R99BK00000001',
    officialRevision: '001',
    title: '[시연] 공공 데이터 플랫폼 운영',
  }),
  Object.freeze({
    noticeNumber: 'R99BK00000002',
    title: '[시연] 통합 웹서비스 구축',
  }),
])
