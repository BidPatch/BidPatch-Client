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

## 다음 개발 목표

- [ ] **계정과 데이터 저장** — [Spring 서버](https://github.com/BidPatch/BidPatch-Server)의 회원가입·로그인 API를 연결하고, 다시 접속했을 때 내 공고와 검토 이력을 불러옵니다.
- [ ] **참여 공고 가져오기** — 크롬 확장 프로그램에서 나라장터 나의투찰내역을 가져오고, 중복 등록과 수집 실패를 구분합니다.
- [ ] **정정 자동 확인** — 정기 점검 결과와 마감 임박 공고를 홈에 모으고, 조회에 실패한 경우 마지막 확인 시각을 표시합니다.
- [ ] **AI 서류 검토** — 공고 버전별 분석 결과를 연결해 실제 문서에서 근거를 찾고, 보완 전후의 검토 결과를 비교합니다.

<details>
<summary><strong>개발 환경과 테스트</strong></summary>

React · TypeScript · Vite · CSS Modules · Lucide · [Pretendard](public/Pretendard-OFL.txt)

Node.js 22.12 이상 22.x 및 npm을 사용합니다.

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
```

브라우저 테스트는 빌드한 앱을 `/BidPatch-Client/` 경로에서 실행합니다. 화면을 변경한 뒤에는 다시 빌드하고 `npm run screenshots`로 README 이미지를 갱신할 수 있습니다.

[배포 워크플로](.github/workflows/pages.yml)는 `main`에 변경 사항이 반영되면 검사와 빌드를 거쳐 `dist`를 GitHub Pages에 배포합니다.

</details>

<p align="center"><sub>2026 LangChain Personal Agent Hackathon · BidPatch Web Client</sub></p>
