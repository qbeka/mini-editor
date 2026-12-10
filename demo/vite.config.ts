import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { miniEditor } from '@qbeka/mini-editor/vite'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [miniEditor(), react()],
  server: { port: 5173, strictPort: true },
  build: {
    rollupOptions: { input: { main: resolve(__dirname, 'index.html'), demo: resolve(__dirname, 'demo/index.html') } },
  },
})
