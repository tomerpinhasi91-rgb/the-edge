import React from 'react'
import ReactDOM from 'react-dom/client'
import { AppProvider } from './lib/context'
import App from './App'
import './index.css'
import { initAnalytics } from './lib/analytics'

initAnalytics()

// Something shared into the app (Android share sheet): grab it before anything else touches the URL.
// Accepts our names and the standard ones, in the query string or the hash.
// Temporary: remember how the installed app was opened, to diagnose sharing from other apps
try { window.__launchUrl = window.location.pathname + window.location.search + window.location.hash } catch (e) {}
;(() => {
  try {
    const q = new URLSearchParams(window.location.search + '&' + window.location.hash.replace(/^#/, ''))
    const get = (...k) => k.map(x => q.get(x)).find(Boolean) || ''
    const share = { url: get('share_url', 'url', 'link'), text: get('share_text', 'text', 'body', 'description'), title: get('share_title', 'title', 'subject', 'name') }
    if (share.url || share.text) {
      sessionStorage.setItem('te_share_pending', JSON.stringify(share))
      window.history.replaceState({}, '', '/')
    }
  } catch (e) {}
})()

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
