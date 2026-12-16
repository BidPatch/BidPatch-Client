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
        // An existing dist/ can be a login build connected to a real API.
        command:
          'node node_modules/vite/bin/vite.js build --outDir node_modules/.tmp/demo-mode --base /BidPatch-Client/ && node node_modules/vite/bin/vite.js preview --outDir node_modules/.tmp/demo-mode --host 127.0.0.1 --port 4177 --strictPort --base /BidPatch-Client/',
        env: { VITE_API_BASE_URL: '', VITE_EXAMPLE_API: 'false' },
        url: 'http://127.0.0.1:4177/BidPatch-Client/',
      },
})
