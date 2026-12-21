import { fileURLToPath } from 'node:url'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const target = loadEnv(mode, process.cwd(), 'BIDPATCH_').BIDPATCH_DEV_API_TARGET
  return {
    base: './',
    plugins: [
      react(),
      {
        name: 'pdfjs-resources',
        apply: 'build',
        // Preserve PDF.js resource names for on-demand Korean CMaps, fonts and scanned pages.
        generateBundle() {
          const root = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json')))
          for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
            for (const name of readdirSync(join(root, folder))) {
              this.emitFile({
                type: 'asset',
                fileName: 'pdfjs/' + folder + '/' + name,
                source: readFileSync(join(root, folder, name)),
              })
            }
          }
        },
      },
    ],
    server: target ? { proxy: { '/api/v1': target } } : undefined,
  }
})
