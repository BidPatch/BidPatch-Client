import { defineConfig } from '@playwright/test'

// Separate origin and process. No live site or private backend is contacted.
export default defineConfig({
  testDir: './integration',
  workers: 1,
  reporter: 'line',
  use: { baseURL: 'http://127.0.0.1:4178/', locale: 'ko-KR', timezoneId: 'Asia/Seoul' },
  webServer: {
    command:
      'node node_modules/vite/bin/vite.js build --outDir node_modules/.tmp/server-mode && node node_modules/vite/bin/vite.js preview --outDir node_modules/.tmp/server-mode --host 127.0.0.1 --port 4178 --strictPort',
    env: { VITE_API_BASE_URL: '/api/v1', VITE_EXAMPLE_API: 'false' },
    url: 'http://127.0.0.1:4178/',
  },
})
