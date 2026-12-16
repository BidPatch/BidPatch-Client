# BidPatch Chrome 확장 프로그램

나라장터 **나의투찰내역**에서 사용자가 선택한 공고를 BidPatch 추적 목록에 등록합니다. Spring으로 공고번호와 화면에서 확인한 공고차수를 보내고, 접수 번호를 받아 기존 React 웹의 가져오기 결과 화면을 엽니다.

```mermaid
flowchart LR
    A[나라장터 나의투찰내역] --> B[Chrome 확장에서 가져올 공고 선택]
    B --> C[Spring에 선택한 공고 등록 요청]
    C --> D[접수 번호 수신]
    D --> E[React에서 가져오기 결과 조회]
```

## 예제 공고로 시연

시연용 확장은 가상 공고 두 건을 제공하고, 선택한 공고를 로컬 모의 API에 등록합니다. React는 평소와 같은 `importId` 주소로 열리고 모의 API에서 등록 결과를 조회합니다. 시연 빌드는 지정한 로컬 React에서 실행 요청을 받습니다.

1. 저장소 루트에서 `chrome-extension/`으로 이동해 빌드합니다. 모의 API를 실행한 터미널은 열어 둡니다.

   ```sh
   cd chrome-extension
   npm run build:demo
   npm run demo:api
   ```

2. 다른 터미널에서 저장소 루트의 React 앱을 실행합니다.

   ```sh
   VITE_API_BASE_URL=http://127.0.0.1:8788/api/v1 npm run dev -- --host localhost --port 5173 --strictPort
   ```

3. `chrome://extensions`의 **압축해제된 확장 프로그램을 로드합니다**에서 `chrome-extension/dist-demo` 폴더를 선택합니다. 이미 열린 BidPatch 탭은 새로고침합니다.
4. React에서 시연 계정 `demo@bidpatch.example` / `BidPatchDemo123!`로 로그인한 뒤 **내 공고 → 확장으로 가져오기**를 누릅니다. 열린 확장 화면에서 **시연 계정으로 로그인**하고 예제 공고를 선택해 가져옵니다.
5. 자동으로 열린 React 결과 탭에서 로그인 안내가 표시되면 같은 시연 계정으로 로그인합니다. **가져오기 완료**와 선택한 공고가 표시되는지 확인합니다.

모의 API를 재시작하면 시연 데이터가 초기화됩니다. 새 시연을 시작할 때 Chrome 확장 목록에서도 시연용 확장을 다시 로드합니다.

## 로컬 설치

```sh
cd chrome-extension
npm test
npm run build
```

`chrome://extensions`에서 **개발자 모드**를 켜고 **압축해제된 확장 프로그램을 로드합니다**에서 `chrome-extension/dist` 폴더를 선택합니다. 코드를 변경했으면 다시 빌드한 뒤 확장 프로그램 카드의 새로고침 버튼을 누릅니다.

| 구성 | 로컬 기본값 |
| --- | --- |
| Spring API | `http://localhost:8080/api/v1/` |
| React 웹 | `http://localhost:5173/` |

React에서 실제 가져오기 결과를 조회하려면 최신 서버 인증에 대응하는 웹 코드에서 `VITE_API_BASE_URL`에 같은 Spring API 주소를 설정합니다. [React 인증 연동 PR](https://github.com/BidPatch/BidPatch-Client/pull/8)

팀 데모 주소를 쓰려면 두 주소를 지정해 다시 빌드합니다. 확장 프로그램의 네트워크 권한도 지정한 API 호스트에 맞춰 생성됩니다. React 주소가 경로를 포함하면 그 경로 아래 결과를 엽니다.

```sh
BIDPATCH_EXTENSION_API_BASE=https://api.example.org/api/v1/ \
BIDPATCH_EXTENSION_WEB_BASE=https://web.example.org/bidpatch/ \
npm run build
```

## 사용 흐름

1. React의 **내 공고 → 확장으로 가져오기**를 누르면 설치된 확장이 나라장터를 엽니다. 크롬 도구 모음의 확장 메뉴에서도 **나라장터 열기**를 실행할 수 있습니다. 나라장터에서 직접 로그인한 뒤 **입찰 → 입찰진행 → 나의투찰내역**으로 이동합니다. [나라장터 메뉴 안내가 포함된 국립중앙도서관 공고](https://www.nl.go.kr/NL/contents/N50601000000.do?id=54177&schM=view)
2. 해당 화면에서 확장을 다시 열고 BidPatch 계정으로 로그인합니다. 현재 화면에서 찾은 공고 중 추적할 항목을 선택합니다. 공고차수를 확인할 수 없는 항목은 공고번호만 사용합니다. 다른 페이지에 있는 공고는 해당 페이지에서 확장을 다시 열어 선택할 수 있습니다.
3. 같은 BidPatch 계정으로 React 웹과 확장을 이용합니다. 전송 직전에 확장이 원래 탭의 표와 선택한 공고번호·차수를 다시 읽습니다. 계정이나 로그인 세션이 달라졌거나 화면에서 선택을 확인할 수 없으면 다시 선택해 주세요.
4. Spring이 요청을 접수하면 React의 `#/notices?importId=…`가 열립니다. 처리 대기 중이면 해당 화면에서 다시 조회할 수 있습니다. 제출 원본은 BidPatch 웹에서 공고에 연결합니다.

## 기존 서비스와 연결되는 지점

| 기능 | 연결 지점 |
| --- | --- |
| 확장 로그인 | `POST /api/v1/auth/login`에서 토큰 발급 후 Bearer로 `GET /api/v1/users/me` 호출 |
| 인증 갱신 | `POST /api/v1/auth/refresh` · 액세스 토큰이 만료되었거나 인증이 거절되면 리프레시 토큰으로 한 번 갱신 |
| 공고 가져오기 | `POST /api/v1/tracked-notice-imports` · `Idempotency-Key` 헤더와 `candidates` 전송 |
| 접수 응답 | `202 Accepted`의 `importId` 사용 |
| 결과 화면 | `#/notices?importId=…` · React가 `GET /api/v1/tracked-notice-imports/{importId}` 호출 |

확장의 **상태 확인 후 재시도**는 접수된 작업의 결과를 서버에서 확인합니다. 재시도할 때는 미리보기에 나온 가져오기 ID와 공고번호·차수를 확인합니다.

- 재시도 가능한 실패나 미확인 공고는 사용자가 확인하면 새 키로 요청합니다. 같은 계정에서 이미 후속 요청이 접수된 공고와 차수는 이전 묶음에서 제외합니다.
- 접수 응답이 끊겼다면 **같은 요청 다시 보내기**로 기존 키와 요청 본문을 재사용합니다. 결과 탭을 다시 여는 동작은 공고 등록을 반복하지 않습니다.
- 브라우저에 작업 기록이 없으면 로그인한 계정의 서버 결과에서 최초 선택한 공고번호와 관측 차수를 확인합니다. 최초 선택을 복원할 수 없으면 나라장터에서 다시 선택해 주세요.

```json
{
  "candidates": [
    { "noticeNumber": "R26BK01503660", "officialRevision": "001" }
  ]
}
```

나라장터 화면을 읽을 권한은 사용자가 해당 탭에서 확장을 열 때 부여됩니다. 공고명은 선택 화면에만 쓰며, Spring에 보내는 항목은 공고번호와 확인한 차수입니다. BidPatch 토큰은 브라우저의 확장 세션 저장소에 보관합니다. 인증 토큰을 갱신하거나 응답이 끊긴 요청을 다시 보낼 때는 같은 계정에서 기존 `Idempotency-Key`와 요청 본문을 사용합니다.

서버는 계정별 최신 리프레시 토큰 한 개를 유지합니다. 웹과 확장에서 같은 계정으로 따로 로그인하면 먼저 로그인한 쪽은 액세스 토큰 만료 후 다시 로그인할 수 있습니다. 로그아웃하면 서버에서 해당 계정의 토큰을 폐기합니다.

웹에서 확장으로 보내는 실행 요청에는 요청 ID와 실행 모드가 들어갑니다. 확장은 빌드에 지정된 React 출처와 경로에서 들어온 요청을 확인한 뒤 화면을 엽니다. 다시 빌드한 뒤에는 크롬 확장 목록의 새로고침과 React 탭 새로고침을 한 번씩 실행합니다.

- [Spring 로그인·프로필 구현](https://github.com/BidPatch/BidPatch-Server/blob/e523507a7704591d607d69151da809c44c464e6a/src/main/java/com/bidpatch/server/user/controller/UserController.java#L40-L58)
- [웹의 API 연동과 가져오기 결과 조회](../docs/api.md)

## 가져오기 코드 구조

| 파일 | 역할 |
| --- | --- |
| `popup.mjs` | 선택·로그인·재시도 화면과 사용자 입력 처리 |
| `notice-reader.mjs`, `read-bids.js` | 탭과 문서 확인, 나라장터 표 판독, 전송 직전 선택 행 재확인 |
| `candidate-utils.mjs` | 공고 식별, 요청당 100건 제한값, 공고번호와 차수만 담은 요청 본문 생성 |
| `background.mjs`, `web-bridge.js` | 실행 요청 전달과 결과 화면 연결 |
| `import-service.mjs` | 사용자별 가져오기와 재시도 순서 제어 |
| `import-api.mjs`, `import-session.mjs` | Spring HTTP 요청, 로그인과 토큰 갱신 |
| `import-storage.mjs` | 세션과 사용자별 요청 이력 저장 및 복구 |
| `import-retry.mjs`, `import-errors.mjs` | 재시도 대상 판별과 사용자 안내 문구 관리 |

화면을 다시 읽을 때는 사용자가 선택한 차수의 표기까지 같아야 합니다. 서버 요청과 재시도 이력을 비교할 때는 `1`과 `001`을 같은 차수로 처리합니다. 차수를 알 수 없는 경우와 최초 차수 `000`은 구분합니다.

## 팀 환경에서 확인할 항목

- 실제 로그인 상태의 나라장터 화면에서 목록, 페이지 이동, 공고번호와 차수 표시를 확인합니다. 화면 구성을 인식할 수 없는 경우 확장 팝업에 상태가 표시됩니다.
- 팀 Spring에서 가져오기 `POST`와 결과 조회 `GET`을 제공하고, 같은 환경의 React 웹에서 `importId`로 결과 화면을 열어 등록 상태를 확인합니다.
- Spring 응답이 `Invalid CORS request`이면 `chrome://extensions`에 표시되는 확장 ID를 확인합니다. 팀 Spring의 `BIDPATCH_API_ORIGINS`에 해당 `chrome-extension://<확장 ID>`를 등록할 수 있습니다. [Spring Origin 설정](https://github.com/BidPatch/BidPatch-Server/blob/e523507a7704591d607d69151da809c44c464e6a/src/main/java/com/bidpatch/server/user/security/ApiSecurity.java#L27-L40)
