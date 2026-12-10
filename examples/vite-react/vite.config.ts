import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { miniEditor } from '@qbeka/mini-editor/vite'

export default defineConfig({
  plugins: [miniEditor(), react()],
})
