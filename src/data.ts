import type { Change, Doc, Evidence, Item, Notice, Unit } from './model.ts'

export const demoNow = '2026-12-12T10:30:00+09:00'
const day = 86_400_000
const dayIndex = (iso: string) => Math.floor((Date.parse(iso) + 9 * 3_600_000) / day)

export function daysLeft(deadline: string | null, now: string): number | null {
  return deadline && Number.isFinite(Date.parse(deadline)) ? dayIndex(deadline) - dayIndex(now) : null
}

const koreaTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export function dateText(iso: string | null): string {
  return iso && Number.isFinite(Date.parse(iso)) ? koreaTime.format(Date.parse(iso)) : '미확인'
}

const evidence = (file: string, location: string, excerpt: string): Evidence => ({
  file,
  location,
  excerpt,
})
const file = (name: string, size: number, id = name): Doc => ({
  id,
  name,
  size,
  uploadedAt: '2026-12-09T14:25:00+09:00',
})
const unit = (code: string, label: string): Unit => ({ code, label, markedAt: null })
const at = (date: string) => '2026-12-' + date + ':00+09:00'
const license = (): Item => ({
  id: 'license',
  title: '사업자등록증',
  status: 'MET',
  reason: '업로드한 사본에서 상호와 사업자등록번호를 확인했습니다.',
  nextAction: '추가 조치가 없습니다.',
  noticeEvidence: evidence('입찰공고문.pdf', '2쪽 참가 자격', '사업자등록증 사본 1부를 첨부한다.'),
  documentEvidence: evidence(
    '사업자등록증.pdf',
    '1쪽',
    '사업자등록증 사본 · 상호 및 사업자등록번호 기재',
  ),
})
const change = (
  summary: string,
  category: Change['category'],
  detectedAt: string,
  before: Evidence,
  after: Evidence,
  itemId?: string,
): Change => ({
  id: 'change-' + detectedAt.slice(8, 16),
  summary,
  category,
  detectedAt,
  before,
  after,
  itemId,
})
const proof = evidence('제안요청서.pdf', '3쪽 제출 서류', '유사 사업 실적증명서 2건을 제출해야 합니다.')
const accessibility = evidence(
  '과업지시서.pdf',
  'II-7 접근성',
  '무예 백과 메뉴 및 관련 페이지를 한국형 웹 콘텐츠 접근성 지침(KWCAG) 2.2 기준에 따라 개발한다.',
)
const base = (): Pick<
  Notice,
  | 'items'
  | 'changes'
  | 'units'
  | 'documents'
  | 'status'
  | 'phase'
  | 'revision'
  | 'version'
  | 'previousRevision'
> => ({
  items: [license()],
  changes: [],
  units: [unit('PROPOSAL', '기술제안서'), unit('PRICE_BID', '가격입찰서')],
  documents: [file('사업자등록증.pdf', 214536, 'license')],
  status: 'ACTIVE',
  phase: 'READY',
  revision: '000',
  version: 1,
  previousRevision: null,
})

// All agencies, dates, excerpts and review outcomes here are illustrative demo fixtures.
export const initialNotices: Notice[] = [
  {
    ...base(),
    id: 'system',
    reviewCompletedAt: at('12T09:30'),
    title: '통합 업무 시스템 개선 용역',
    agency: '한국정보화진흥센터',
    number: 'R26BK00000001',
    revision: '001',
    previousRevision: '000',
    version: 2,
    deadline: at('13T17:00'),
    items: [
      {
        id: 'proof',
        requirement: {
          applicability: '입찰 참가자 공통',
          requiredDocuments: ['실적증명서'],
          criteria: '유사 사업 수행 실적 2건 이상',
          dueAt: at('13T17:00'),
          submissionMethod: '나라장터 전자제출',
        },
        title: '유사 사업 실적증명서',
        status: 'NEEDS_UPDATE',
        reason: '요구 실적이 2건으로 늘었고 검토 서류에서는 1건을 확인했습니다.',
        nextAction: '유사 사업 실적증명서 1건 추가',
        noticeEvidence: proof,
        documentEvidence: evidence('실적증명서.pdf', '1쪽 실적 내역', '유사 사업 수행 실적 1건'),
      },
      license(),
    ],
    documents: [file('실적증명서.pdf', 254103, 'proof-original'), ...base().documents],
    units: [unit('PROOF', '실적증명서'), ...base().units],
    changes: [
      change(
        '실적증명서 제출 요건 1건 → 2건',
        '요건 변경',
        at('12T09:10'),
        { ...proof, excerpt: '유사 사업 실적증명서 1건을 제출해야 합니다.' },
        proof,
        'proof',
      ),
    ],
  },
  {
    ...base(),
    id: 'portal',
    reviewCompletedAt: at('12T09:20'),
    title: '대표 홈페이지 개편 사업',
    agency: '서울문화재단',
    number: 'R26BK00000002',
    deadline: at('14T14:00'),
    revision: '002',
    previousRevision: '001',
    version: 3,
    items: [
      {
        id: 'plan',
        title: '사업 수행계획서',
        status: 'MISSING',
        nextAction: '사업 수행계획서 업로드',
        reason: '검토용 파일에서 사업 수행계획서를 찾지 못했습니다.',
        noticeEvidence: evidence(
          '제안요청서.pdf',
          '5쪽 제안서 구성',
          '사업 수행계획서는 별도 파일로 제출한다.',
        ),
      },
      license(),
    ],
    changes: [
      change(
        '입찰서 마감일 12월 12일 → 14일',
        '마감 변경',
        at('11T08:48'),
        evidence('공고문.pdf', '1쪽 입찰 일정', '12월 12일 14시 마감'),
        evidence('공고문.pdf', '1쪽 입찰 일정', '12월 14일 14시 마감'),
      ),
    ],
  },
  {
    ...base(),
    id: 'unesco',
    reviewCompletedAt: at('10T11:00'),
    title: '무예 백과 데이터베이스 구축 용역',
    agency: '유네스코국제무예센터',
    number: 'R26BK01503660',
    deadline: at('17T17:00'),
    revision: '001',
    previousRevision: '000',
    version: 2,
    items: [
      {
        id: 'access',
        title: '웹 접근성 기준',
        status: 'NEEDS_UPDATE',
        nextAction: '기술제안서에 KWCAG 2.2 적용 계획 보완',
        reason: '기술제안서에 접근성 점검 계획은 있으나 적용 기준과 범위가 빠져 있습니다.',
        noticeEvidence: accessibility,
        documentEvidence: evidence(
          '기술제안서.docx',
          '3.2 UI 설계',
          '주요 화면에 대한 접근성 점검을 수행합니다.',
        ),
      },
      license(),
    ],
    changes: [
      change(
        '과업지시서에 웹 접근성 기준 추가',
        '첨부 변경',
        at('10T08:35'),
        { ...accessibility, excerpt: '기존 과업지시서에 관련 조항 없음' },
        accessibility,
        'access',
      ),
    ],
    documents: [file('기술제안서.docx', 3245120, 'proposal'), ...base().documents],
  },
  {
    ...base(),
    id: 'cloud',
    reviewCompletedAt: at('11T16:45'),
    title: '클라우드 기반 자료관리 플랫폼 구축',
    agency: '한국문화정보원',
    number: 'R26BK00000004',
    deadline: at('22T10:00'),
    items: [
      {
        id: 'joint',
        requirement: {
          applicability: '공동수급으로 참여하는 경우',
          requiredDocuments: ['공동수급협정서'],
          criteria: '공동수급체 구성원 확인',
          dueAt: at('21T18:00'),
          submissionMethod: '나라장터 전자제출',
        },
        title: '공동수급협정서',
        status: 'CHECK',
        nextAction: '공동수급협정서 제출 대상 확인',
        reason: '공동수급으로 참여할 때만 필요한 서류입니다. 참여 유형을 확인해 주세요.',
        noticeEvidence: evidence(
          '입찰공고문.pdf',
          '4쪽 공동계약',
          '공동수급체에 한해 협정서를 제출한다.',
        ),
      },
      license(),
    ],
    units: [unit('JOINT_AGREEMENT', '공동수급협정서'), ...base().units],
  },
  {
    ...base(),
    id: 'archive',
    title: '도시기록 디지털 아카이브 고도화',
    agency: '서울기록원',
    number: 'R26BK00000005',
    deadline: at('09T16:00'),
    status: 'ENDED',
  },
  {
    ...base(),
    id: 'library',
    title: '도서관 통합 검색 서비스 운영',
    agency: '국립중앙도서관',
    number: 'R26BK00000006',
    deadline: null,
    status: 'UNKNOWN',
    phase: 'FAILED',
    revision: null,
    version: 0,
    items: [],
    documents: [],
    units: [],
  },
]
