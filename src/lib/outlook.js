// Outlook helpers for the browser. Status is cached for the session so buttons appear instantly.
import { useEffect, useState } from 'react'
import { authedPost } from './ai'

let cached = null, inflight = null
const listeners = new Set()

export const getOutlookStatus = async (force = false) => {
  if (cached && !force) return cached
  if (!inflight || force) inflight = authedPost('/api/outlook', { action: 'status' }).catch(() => ({ configured: false, connected: false }))
  cached = await inflight
  listeners.forEach(fn => fn(cached))
  return cached
}

export const useOutlookStatus = () => {
  const [status, setStatus] = useState(cached)
  useEffect(() => {
    listeners.add(setStatus)
    getOutlookStatus().then(setStatus)
    return () => listeners.delete(setStatus)
  }, [])
  return status || { configured: false, connected: false }
}

export const connectOutlook = async () => {
  const { url } = await authedPost('/api/outlook', { action: 'connect' })
  window.location.href = url
}
export const disconnectOutlook = async () => { await authedPost('/api/outlook', { action: 'disconnect' }); return getOutlookStatus(true) }
export const sendViaOutlook = (to, subject, body, cc) => authedPost('/api/outlook', { action: 'send', to, subject, body, cc })
export const outlookCalendar = (days = 1) => authedPost('/api/outlook', { action: 'calendar', days })
