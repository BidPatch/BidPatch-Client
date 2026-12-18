import { MAX_CANDIDATES } from './candidate-utils.mjs'

const PROBLEMS = {
  AUTH_REQUIRED: 'BidPatch에 로그인해 주세요.',
  SESSION_CHANGED: '로그인 정보가 바뀌었습니다. 계정을 확인하고 공고를 다시 선택해 주세요.',
  INVALID_LOGIN: '이메일과 비밀번호를 입력해 주세요.',
  LOGIN_REJECTED: '이메일 또는 비밀번호를 확인해 주세요.',
  NETWORK_ERROR: 'BidPatch 서버에 연결하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.',
  REQUEST_TIMEOUT: '서버의 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.',
  SERVER_BUSY: '서버에서 처리를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  INVALID_RESPONSE: '서버의 처리 결과를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  INVALID_SELECTION: '가져올 공고와 차수를 확인해 주세요.',
  TOO_MANY_CANDIDATES: `한 번에 공고를 최대 ${MAX_CANDIDATES}건까지 가져올 수 있습니다. 선택한 공고 수를 줄여 주세요.`,
  PRIOR_IMPORT_PENDING: '앞서 보낸 가져오기 요청부터 다시 확인해 주세요.',
  IMPORT_INTERRUPTED: '가져오기 응답을 받기 전에 작업이 중단되었습니다. 다시 시도해 주세요.',
  IMPORT_UNAVAILABLE: '서버에 공고 가져오기 API가 준비되어 있지 않습니다.',
  G2B_NOT_CONFIGURED: '서버에 나라장터 OpenAPI 인증키가 설정되어 있지 않습니다. 서버 설정을 확인해 주세요.',
  IMPORT_FORBIDDEN: '공고를 가져올 권한이 없습니다. BidPatch 계정과 서버 설정을 확인해 주세요.',
  IMPORT_CONFLICT: '가져오기 요청이 서버에 등록된 내용과 충돌합니다. BidPatch에서 등록 내역을 확인해 주세요.',
  IMPORT_REJECTED: '선택한 공고를 가져올 수 없습니다. 공고와 차수를 확인해 주세요.',
  LOGOUT_REJECTED: '서버에서 로그아웃을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  NOTHING_TO_RETRY: '다시 시도할 가져오기 요청이 없습니다.',
  RETRY_PLAN_CHANGED: '다시 시도할 공고가 바뀌었습니다. 새 목록을 확인한 뒤 진행해 주세요.',
  RESULT_UNAVAILABLE: '처음 선택한 공고를 확인할 수 없습니다. 나의투찰내역에서 다시 선택해 주세요.',
  RESULT_PENDING: '공고를 확인하고 있습니다. 잠시 후 결과를 다시 조회해 주세요.',
  RESULT_NOT_FOUND: '이 가져오기 결과를 확인할 수 없습니다. 필요한 공고를 다시 선택해 주세요.',
  RESULT_OPEN_FAILED: '가져오기는 접수되었습니다. 결과 열기를 다시 눌러 주세요.',
  STATE_UNAVAILABLE: '확장 프로그램의 저장 상태를 읽거나 저장하지 못했습니다. 팝업을 다시 열어 주세요.',
  UNKNOWN_MESSAGE: '지원하지 않는 확장 프로그램 요청입니다.',
}

export function problem(code) {
  return { code, message: PROBLEMS[code] }
}
