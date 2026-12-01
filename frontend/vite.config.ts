import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Reactプラグインを読み込み、開発中にTSXの変更を画面へ反映できるようにする。
  plugins: [react()],
  server: {
    // /apiをExpressへ転送し、開発時もブラウザーから相対パスでAPIとCookieを扱えるようにする。
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
})
