# BidPatch Client

React, TypeScript, Vite로 구성한 BidPatch 웹 프런트엔드입니다.

## 로컬 실행

Node.js 22.12 이상인 22.x 버전과 npm을 사용합니다.

```sh
npm ci
npm run dev
```

기본 개발 서버 주소는 `http://localhost:5173`입니다.

## 검증과 빌드

```sh
npm run lint
npm run build
```

Vercel에서는 Vite 프리셋, 빌드 명령 `npm run build`, 출력 디렉터리 `dist`를 사용합니다.
