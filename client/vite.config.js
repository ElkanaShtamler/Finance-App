import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The local API: node rulesServer.js
  server: {
    proxy: { '/api': 'http://127.0.0.1:4001' },
  },
  build: {
    outDir: 'dist',
  },
})
