import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Only the combined public deployment serves the recovery worker. Browsing
// continues normally if registration is unavailable or disabled.
if (import.meta.env.PROD && window.location.origin === 'https://hireonyx.vellnorth.com' &&
    import.meta.env.VITE_BACKEND_URL === window.location.origin && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/hireonyx-startup.js', { updateViaCache: 'none' }).catch(() => {})
  }, { once: true })
}
