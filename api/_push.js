// Phone/desktop push notifications (Web Push). Needs VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY in Vercel.
const { integrationsGet, integrationsDelete } = require('./_shared')

const configured = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)

let wp = null
function webpush() {
  if (!wp) {
    wp = require('web-push')
    wp.setVapidDetails('mailto:' + ((process.env.ADMIN_EMAILS || 'admin@example.com').split(',')[0].trim()), process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY)
  }
  return wp
}

// payload: { title, body, url }
async function sendPushToUser(userId, payload) {
  if (!configured()) return { sent: 0, skipped: 'VAPID keys not set' }
  const subs = await integrationsGet(userId, 'push')
  let sent = 0
  for (const s of subs) {
    try { await webpush().sendNotification(s.data, JSON.stringify(payload), { TTL: 6 * 3600 }); sent++ }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await integrationsDelete(userId, 'push', s.key) } // phone unsubscribed
  }
  return { sent, devices: subs.length }
}

module.exports = { configured, sendPushToUser }
