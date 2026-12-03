// Service worker: shows push notifications and opens the app when one is tapped.
// Keeps an offline page ready, so the installed app shows a friendly screen instead of an error
const OFFLINE = '/offline.html'
const CACHE = 'edge-offline-v1'
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([OFFLINE, '/icons/icon-192.png'])).then(() => self.skipWaiting()))
})

// Only page loads are touched: always try the network first (so you never see an old version),
// and fall back to the offline page if there is no connection. API calls and files pass straight through.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE)))
})
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch (e) { data = { body: event.data && event.data.text() } }
  event.waitUntil(self.registration.showNotification(data.title || 'the edge', {
    body: data.body || '', icon: '/favicon.svg', badge: '/favicon.svg', data: { url: data.url || '/' }, tag: data.tag || 'edge'
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { c.navigate(url).catch(() => {}); return c.focus() } }
    return self.clients.openWindow(url)
  }))
})
