import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/speech': {
        target: 'ws://localhost:8000',
        ws: true,
      },
      '/ws': {
        target: 'ws://localhost:8000',
        ws: true,
      },
      '/media-stream': {
        target: 'ws://localhost:8000',
        ws: true,
      },
      '/api': {
        target: 'http://localhost:8000',
      },
      '^/mcp$': {
        target: 'http://localhost:8000',
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})