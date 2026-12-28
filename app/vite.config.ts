import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  root: page('.'),
  base: process.env.PLUMB_BASE ?? '/',
  plugins: [react()],
  server: { fs: { allow: [page('..')] } },
  build: {
    outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0,
    rolldownOptions: {
      input: {
        ask: page('index.html'), baseline: page('instrument/index.html'), adapt: page('instrument/adapt/index.html'),
        serve: page('instrument/serve/index.html'), corrections: page('instrument/corrections/index.html'),
      },
    },
  },
})
