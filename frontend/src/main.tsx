import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// index.htmlのroot要素にAppを描画し、ブラウザーにReactの画面を表示する。
// StrictModeで囲み、開発時に副作用の後片付けなどの問題を見つけやすくする。
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
