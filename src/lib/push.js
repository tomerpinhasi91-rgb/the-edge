// Turn phone/desktop alerts on or off for this device.
import { authedPost } from './ai'

const b64ToUint8 = (b64) => {
  const pad = '='.repeat((4 - b64.length % 4) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export const isIOSNotInstalled = () => {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone
  return ios && !standalone
}

export const currentPushSubscription = async () => {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration('/sw.js')
  return reg ? reg.pushManager.getSubscription() : null
}

export const enablePush = async () => {
  if (!pushSupported()) throw new Error(isIOSNotInstalled() ? 'On iPhone, first add the edge to your Home Screen (Share → Add to Home Screen), then open it from there.' : 'This browser does not support notifications')
  const { configured, publicKey } = await authedPost('/api/push', { action: 'key' })
  if (!configured) throw new Error('Phone alerts are not set up yet (VAPID keys missing in Vercel)')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Notifications were blocked — allow them in your browser settings')
  const reg = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const old = await reg.pushManager.getSubscription()
  if (old) await old.unsubscribe().catch(() => {}) // start clean, in case it was made with an old key
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(publicKey) })
  await authedPost('/api/push', { action: 'subscribe', subscription: sub.toJSON() })
  return true
}

export const disablePush = async () => {
  const sub = await currentPushSubscription()
  if (sub) { await authedPost('/api/push', { action: 'unsubscribe', subscription: sub.toJSON() }).catch(() => {}); await sub.unsubscribe() }
}

export const testPush = (delay = 0) => authedPost('/api/push', { action: 'test', delay })
