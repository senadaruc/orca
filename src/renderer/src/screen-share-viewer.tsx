import './assets/main.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ScreenShareViewer } from './components/screen-share/viewer/ScreenShareViewer'

const container = document.getElementById('root')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <ScreenShareViewer />
    </StrictMode>
  )
}
