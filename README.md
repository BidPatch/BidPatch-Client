<p align="center">
  <img src="public/mark.svg" width="52" alt="">
</p>
<h1 align="center">BidPatch</h1>
<p align="center">
  <strong>공공 IT 입찰 정정 비서</strong><br>
  참여한 공고가 바뀌면, 어떤 서류를 왜 보완해야 하는지 원문과 함께 확인하세요.
</p>
<p align="center">
  <a href="https://bidpatch.github.io/BidPatch-Client/"><strong>웹 데모 열기 ↗</strong></a>
  &nbsp; · &nbsp;
  <a href="https://bidpatch.github.io/BidPatch-Client/#/detail?id=system&amp;tab=changes">정정 비교</a>
  &nbsp; · &nbsp;
  <a href="https://bidpatch.github.io/BidPatch-Client/#/detail?id=system&amp;tab=checklist">서류 검토</a>
</p>

## 이번에 추가한 문서 검토 기능

| 화면 | 달라진 점 |
| --- | --- |
| **정정 비교** | 이전과 현재의 검토 결과를 나란히 보고, 상태가 달라진 요건으로 이동합니다. 검토에 쓴 서류가 달라지면 따로 알려 줍니다. |
| **PDF 미리보기** | 근거에 적힌 쪽을 열고 인용문을 강조합니다. 문구 검색과 확대·축소도 지원합니다. |
| **공고 첨부파일** | 파일명과 종류로 첨부를 찾고, 각 파일을 인용한 요건 수를 확인합니다. |
| **서류 업로드** | 서버에 보내기 전 PDF 형식과 공고별 잔여 용량을 확인합니다. 전송 중에 취소할 수 있고, 저장 여부가 불확실하면 목록을 확인한 뒤 같은 요청으로 다시 시도할 수 있습니다. |
| **대시보드** | 3일 이내 마감인 미처리 요건 중 가장 급한 건을 바로 엽니다. |

**체험해 보기** · 예시 공고의 **정정 비교 → 정정 전후 검토 결과 비교**를 펼치면 실적증명서가 **충족 → 보완 필요**로 바뀐 이유를 살펴볼 수 있습니다. [서버 연결과 파일 처리 안내](docs/api.md#파일과-정정-비교)

[![오늘 할 일, 다가오는 마감, 내 공고와 최근 정정을 보여주는 BidPatch 대시보드](docs/screens/dashboard.png)](https://bidpatch.github.io/BidPatch-Client/)

## 실적증명서가 한 건 더 필요하다면

정정공고에서 요구 실적이 **1건에서 2건**으로 늘었습니다. 준비한 증명서는 한 건입니다. 예시 공고에서 부족한 증빙을 찾고 보완하는 과정을 직접 체험할 수 있습니다.

1. [정정 비교 열기](https://bidpatch.github.io/BidPatch-Client/#/detail?id=system&tab=changes)에서 이전 공고와 최신 공고의 문구를 비교합니다.
2. **연결된 요건 확인**을 눌러 제안요청서 3쪽과 실적증명서 1쪽의 발췌를 대조합니다.
3. **서류 보완 → 예시 실적증명서 선택 → 추가하고 재검토**를 누릅니다. 개인 파일은 필요 없습니다.
4. 모의 검토가 끝나면 해당 공고의 요건 충족 수가 **1/2 → 2/2**로 바뀌고, 대시보드의 할 일이 **4건 → 3건**으로 줄어듭니다.

| 정정 전후 비교 | 체크리스트와 근거 |
| :---: | :---: |
| [![공식 차수 000과 001에서 바뀐 실적 요건](docs/screens/changes.png)](docs/screens/changes.png) | [![공고와 검토 서류의 근거를 나란히 표시한 화면](docs/screens/review.png)](docs/screens/review.png) |

## 지금 사용할 수 있는 기능

| 화면 | 할 수 있는 일 |
| --- | --- |
| [대시보드](https://bidpatch.github.io/BidPatch-Client/) | 마감이 가까운 업무와 최근 정정을 확인하고 관련 요건으로 이동합니다. |
| [내 공고](https://bidpatch.github.io/BidPatch-Client/#/notices) | 공고명·기관·공고번호로 검색하고 진행 상태나 마감일로 추립니다. |
| [정정 내역](https://bidpatch.github.io/BidPatch-Client/#/changes) | 요건·마감·첨부 변경을 나눠 보고 공식 차수별 문구와 출처를 대조합니다. |
| [할 일](https://bidpatch.github.io/BidPatch-Client/#/tasks) | 보완할 항목과 직접 확인할 항목을 모아 보고 다음 조치를 확인합니다. |
| [검토 서류](https://bidpatch.github.io/BidPatch-Client/#/documents) | 증빙을 추가하거나 교체하고 이전 파일과 현재 검토 대상을 구분합니다. |
| [제출 표시](https://bidpatch.github.io/BidPatch-Client/#/detail?id=system&tab=submission) | 공식 차수와 제출 단위별로 사용자가 완료 여부를 직접 기록합니다. |
| 데모 계정 | 오른쪽 위 **로그인 → 예시 계정 자동 입력**으로 체험하거나 `@example.com` 주소로 가입합니다. |

> [!IMPORTANT]
> 공개 데모는 2026년 12월 12일을 기준으로 구성한 예시입니다. 로그인 없이 열 수 있으며, 실제 개인정보·비밀번호·입찰 서류는 사용하지 마세요.
>
> 계정과 파일은 현재 탭의 메모리에서만 처리합니다. 로그인·로그아웃 시 작업 내용이 초기화되고, 새로고침하면 가입 정보도 사라집니다. 모의 검토는 파일명에 따라 예시 결과를 보여줍니다. 실제 문서 분석이나 나라장터 제출은 수행하지 않습니다.

## 공고와 검토 기록 다시 보기

- [이전 공고 V1](https://bidpatch.github.io/BidPatch-Client/#/detail?id=system&tab=checklist&versionId=system-v1)에서 실적 1건이 충족된 이유를 확인하고 **최신 기록 보기**로 돌아옵니다.
- 서류를 보완한 뒤 **검토 이력**에서 이전 결과를 선택하면 당시 판단과 사용한 파일을 확인할 수 있습니다. 과거 기록은 읽기 전용입니다.
- 교체한 최신 서류를 삭제해도 이전 파일은 자동으로 복구되지 않습니다. 마지막 유효 서류를 삭제하면 공고 요건과 검토 기록만 남습니다.
- [공고 등록 안내](https://bidpatch.github.io/BidPatch-Client/#/notices?filter=import)에서 추적 등록, 마감으로 인한 제외, 상태 미확인 예시를 확인할 수 있습니다.

## 공고번호로 추적 시작하기

로그인한 뒤 **내 공고**에서 **나라장터 공고번호로 등록** 제목 줄을 눌러 입력란을 펼칩니다. 나라장터에서 복사한 입찰공고번호 한 건을 붙여 넣고 **등록하기**를 누르면 최신 차수와 원문 수집 상태를 확인할 수 있습니다. 등록은 공고를 추적하겠다는 뜻입니다. 실제 투찰이나 서류 제출 이력은 별도로 확인합니다.

| 실행 환경 | 공고 등록 동작 |
| --- | --- |
| API 주소가 없는 공개 데모 | 안내와 결과 예시만 표시합니다. |
| 로컬 로그인 예제 | 시연 계정으로 예제 번호를 등록합니다. 서버를 끄면 예제 기록이 초기화됩니다. |
| Spring 연결 | 팀 서버가 나라장터에서 확인한 결과를 표시합니다. |

[로컬 예제 실행과 오류 복구](docs/api.md#로컬-로그인-예제)

공고번호 등록에는 Chrome 확장이 필요하지 않습니다. 저장소의 `chrome-extension/`은 이전 구현을 보관한 폴더입니다. 기존 접수 링크는 결과 조회용으로 열리며 새 등록을 자동으로 요청하지 않습니다.

## Spring API 연결

[서버 연결 가이드](docs/api.md) · [요청 함수](src/api/client.ts) · [응답 타입](src/api/types.ts) · [브라우저 통합 테스트](integration/server.spec.mjs)

서버 모드에서는 파일을 올리거나 교체한 뒤 **서류 검토 실행**을 눌러 현재 서류를 검토합니다. 정정 후 새 체크리스트가 준비되면 Spring이 기존 검토 대상 서류의 자동 재검토를 예약합니다. 최초 공고의 체크리스트 생성에는 사용자 서류가 필요하지 않습니다.

회원가입 화면에서 **인증코드 받기**를 누르면 서버가 6자리 인증코드를 메일로 보냅니다. 코드는 10분 동안 유효하고, 재발송은 60초 뒤에 할 수 있으며, 5회까지 입력할 수 있습니다. 인증을 마친 이메일로만 가입할 수 있고, 인증 뒤 이메일을 고치면 다시 인증해야 합니다. 체험 모드의 데모 계정은 서버로 보내지 않으므로 인증 단계가 없습니다. 기본 빌드는 체험 모드입니다.

### 데모 녹화 시각

과거 공고를 재생해 녹화할 때는 `VITE_DEMO_NOW`(예: `2026-10-15T09:00:00+09:00`)를 서버 `demo` 프로필의 `BIDPATCH_DEMO_STATUS_REFERENCE_TIME`과 같게 둡니다. 화면의 현재 시각이 그 시점에서 시작해 실제 경과 시간만큼 흐르므로 마감·D-day·캘린더의 오늘이 재생 중인 공고에 맞습니다. 비워 두면 실제 시각을 씁니다.

## 체크포인트 9 확인하기

- **나의 제출 기록**에서 현재 차수에 사용자가 직접 남긴 표시를 볼 수 있습니다. 같은 공고·기한·서류가 모두 충족된 상황에서 제출 표시가 남으면 마감 알림 대상이 되고, 모두 표시했으면 생략합니다. 현재 서류에 보완이 필요하면 제출을 표시해도 안내 대상이 됩니다. 실제 접수 여부는 나라장터에서 확인합니다.
- **알림 → 보완 필요 → 메일 검토**에서 본인에게 보내는 보완 안내 메일의 수신 주소, 공식 차수, 본문과 관련 근거를 확인합니다. 수신자는 인증된 본인 계정 한 명이며 발주기관에는 보내지 않습니다. 열람하거나 닫아도 발송되지 않습니다. **발송 승인** 후 30초 동안 **발송 취소**가 가능하며, 승인 전에는 **발송 거절**로 해당 메일을 종료할 수 있습니다. **모의 발송**에서는 승인해도 실제 메일이 발송되지 않습니다. 정정 반영과 마감 안내 메일에는 기존 수신 설정이 적용됩니다.
- [테스트 Spring 연결 및 API 규약](docs/api.md#체크포인트-9)에서 실제 연동 방법을 확인하세요. 공개 데모와 시연 계정용 로컬 API에는 이 발송 절차가 없습니다.

의존성 설치 후 `npm test`로 포트를 열지 않고 화면 렌더링과 요청·예외 처리를 확인합니다. Playwright의 Chromium 설치 후 `npm run test:api -- --grep CP9`로 제출 이력 비교와 승인·거절·취소 화면을 확인합니다. 두 테스트 모두 모의 API를 사용합니다. 알림이 생략된 이유와 발송 대역 호출 횟수는 동일한 시나리오의 Server 재생 기록으로 대조합니다.

## 다음 개발 목표

- [ ] 실제 Spring 환경에서 인증 만료, 파일 전송과 권한, AI 검토 결과를 검증합니다.
- [ ] 진행 중인 실제 공고의 최신 차수, 저장 원문, 목록과 상세 표시를 대조합니다.
- [ ] 실제 첨부파일 종류·순번 제공 범위를 확인하고 대규모 공고 목록의 집계 응답을 협의합니다.

<details>
<summary><strong>개발 환경과 테스트</strong></summary>

React · TypeScript · Vite · CSS Modules · Lucide · [Pretendard](public/Pretendard-OFL.txt)

Node.js 22.13 이상 22.x 및 npm을 사용합니다.

```sh
npm ci
npm run dev
```

기본 개발 주소는 [localhost:5173](http://localhost:5173)입니다. 데모 실행에 별도의 API 키는 필요하지 않습니다.

```sh
npm run lint
npm test
npm run build
npx playwright install chromium --only-shell
npm run test:e2e
npm run test:api
```

브라우저 테스트는 빌드한 앱을 `/BidPatch-Client/` 경로에서 실행합니다. 화면을 변경한 뒤에는 다시 빌드하고 `npm run screenshots`로 README 이미지를 갱신할 수 있습니다.

[배포 워크플로](.github/workflows/pages.yml)는 `main`에 변경 사항이 반영되면 검사와 빌드를 거쳐 `dist`를 GitHub Pages에 배포합니다.

</details>

<p align="center"><sub>2026 LangChain Personal Agent Hackathon · BidPatch Web Client</sub></p>
