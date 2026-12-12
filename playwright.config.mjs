import { defineConfig } from '@playwright/test'

const remote = process.env.BIDPATCH_DEMO_URL
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: remote || 'http://127.0.0.1:4177/BidPatch-Client/',
    viewport: { width: 1440, height: 900 },
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  },
  webServer: remote
    ? undefined
    : {
        command:
          'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4177 --strictPort --base /BidPatch-Client/',
        url: 'http://127.0.0.1:4177/BidPatch-Client/',
      },
})
