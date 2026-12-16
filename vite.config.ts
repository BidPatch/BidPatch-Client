import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const target = loadEnv(mode, process.cwd(), 'BIDPATCH_').BIDPATCH_DEV_API_TARGET
  return {
    base: './',
    plugins: [react()],
    server: target ? { proxy: { '/api/v1': target } } : undefined,
  }
})
