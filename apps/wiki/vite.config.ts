import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/wiki/',
  plugins: [react(), tailwindcss()],
  build: {
    // The CSP (default-src 'self') rejects inline scripts and data: URIs.
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
  server: {
    proxy: {
      '/auth': 'http://127.0.0.1:8790',
      '/wiki/api': { target: 'http://127.0.0.1:8789', changeOrigin: true },
    },
  },
})
