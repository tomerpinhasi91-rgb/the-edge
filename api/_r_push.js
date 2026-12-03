// Push notification setup for the signed-in user: key | subscribe | unsubscribe | test
const crypto = require('crypto')
const { requireUser } = require('./_auth')
const { integrationsPut, integrationsDelete } = require('./_shared')
const push = require('./_push')

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireUser(req, res)
  if (!user) return
  const { action, subscription } = req.body || {}
  if (!push.configured()) return res.status(200).json({ configured: false })
  try {
    if (action === 'key') return res.status(200).json({ configured: true, publicKey: push.publicKey() })
    const key = subscription && subscription.endpoint ? crypto.createHash('sha1').update(subscription.endpoint).digest('hex').slice(0, 16) : ''
    if (action === 'subscribe') {
      if (!key) return res.status(400).json({ error: 'subscription required' })
      const r = await integrationsPut(user.id, 'push', key, subscription)
      if (!r.ok) return res.status(500).json({ error: 'Could not save — has supabase-integrations.sql been run?' })
      return res.status(200).json({ ok: true })
    }
    if (action === 'unsubscribe') { if (key) await integrationsDelete(user.id, 'push', key); return res.status(200).json({ ok: true }) }
    if (action === 'test') {
      // Short wait so you can leave the app — phones often hide notifications for the app you're looking at
      await new Promise(r => setTimeout(r, Math.min(parseInt((req.body || {}).delay || 0, 10), 8) * 1000))
      return res.status(200).json(await push.sendPushToUser(user.id, { title: 'the edge', body: 'Phone alerts are on ✅ Urgent signals and buying triggers will show up here.', url: '/', tag: 'edge-test-' + Date.now() }))
    }
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e) { return res.status(500).json({ error: e.message }) }
}
