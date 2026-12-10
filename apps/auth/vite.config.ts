import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/auth/',
  plugins: [react(), tailwindcss()],
  build: {
    // The CSP (default-src 'self') rejects inline scripts and data: URIs.
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
  server: {
    proxy: {
      '/auth/api': { target: 'http://127.0.0.1:8790', changeOrigin: true },
    },
  },
})
