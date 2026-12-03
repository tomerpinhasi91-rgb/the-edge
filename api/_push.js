// Phone/desktop push notifications (Web Push). Needs VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY in Vercel.
const { integrationsGet, integrationsDelete } = require('./_shared')

// Keys pasted into Vercel sometimes pick up spaces, quotes or line breaks — strip them
const clean = (v) => String(v || '').replace(/[\s"']/g, '')
const PUB = () => clean(process.env.VAPID_PUBLIC_KEY)
const PRIV = () => clean(process.env.VAPID_PRIVATE_KEY)
const configured = () => !!(PUB() && PRIV())

let wp = null
function webpush() {
  if (!wp) {
    wp = require('web-push')
    wp.setVapidDetails('mailto:' + ((process.env.ADMIN_EMAILS || 'admin@example.com').split(',')[0].trim()), PUB(), PRIV())
  }
  return wp
}

// payload: { title, body, url }
async function sendPushToUser(userId, payload) {
  if (!configured()) return { sent: 0, skipped: 'VAPID keys not set' }
  const subs = await integrationsGet(userId, 'push')
  let sent = 0
  const errors = []
  for (const s of subs) {
    try { await webpush().sendNotification(s.data, JSON.stringify(payload), { TTL: 6 * 3600, urgency: 'high' }); sent++ }
    catch (e) {
      const where = (() => { try { return new URL(s.data.endpoint).hostname } catch (x) { return 'device' } })()
      errors.push(where + ': ' + (e.statusCode ? e.statusCode + ' ' : '') + String(e.body || e.message || e).slice(0, 160))
      if (e.statusCode === 404 || e.statusCode === 410) await integrationsDelete(userId, 'push', s.key) // phone unsubscribed
    }
  }
  return { sent, devices: subs.length, errors }
}

module.exports = { configured, sendPushToUser, publicKey: PUB }
