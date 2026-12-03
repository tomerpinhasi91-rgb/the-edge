import React from 'react'
import ReactDOM from 'react-dom/client'
import { AppProvider } from './lib/context'
import App from './App'
import './index.css'
import { initAnalytics } from './lib/analytics'

initAnalytics()

// Register the service worker on every load: needed for the installed (Android / Home Screen) app,
// the offline screen and phone alerts
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </React.StrictMode>
)
