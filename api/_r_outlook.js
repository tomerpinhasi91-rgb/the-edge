// Outlook actions for the signed-in user:
//   status | connect (returns Microsoft sign-in URL) | disconnect | send | calendar
const { requireUser } = require('./_auth')
const { integrationsGet, integrationsDelete, signState, sbGet } = require('./_shared')
const ol = require('./_outlook')

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireUser(req, res)
  if (!user) return

  const { action, to, cc, subject, body, days } = req.body || {}
  try {
    if (!ol.configured()) return res.status(200).json({ configured: false, connected: false })

    if (action === 'status') {
      const rows = await integrationsGet(user.id, 'outlook')
      const d = rows[0] && rows[0].data
      return res.status(200).json({ configured: true, connected: !!(d && d.refresh_token), email: d && d.email })
    }
    if (action === 'connect') {
      return res.status(200).json({ url: ol.authUrl(signState({ u: user.id })) })
    }
    if (action === 'disconnect') {
      await integrationsDelete(user.id, 'outlook')
      return res.status(200).json({ ok: true })
    }

    const token = await ol.accessTokenFor(user.id)
    if (!token) return res.status(400).json({ error: 'Connect Outlook first (Profile → Connections)' })

    if (action === 'send') {
      await ol.sendMail(token, { to, cc, subject, body })
      return res.status(200).json({ ok: true })
    }
    if (action === 'calendar') {
      const events = await ol.calendar(token, Math.min(Math.max(parseInt(days || 1, 10), 1), 7))
      // Match meetings to this user's accounts
      const r = await sbGet('/rest/v1/accounts?select=data&user_id=eq.' + encodeURIComponent(user.id))
      const accounts = (r.ok && Array.isArray(r.data) ? r.data : []).map(x => x.data).filter(Boolean)
      const match = ol.accountMatcher(accounts)
      const me = (user.email || '').toLowerCase()
      const out = events.map(e => {
        let acc = null
        for (const a of e.attendees) { if (a.email !== me) { acc = match(a.email); if (acc) break } }
        if (!acc) acc = accounts.find(a => a.name && e.subject && e.subject.toLowerCase().includes(a.name.toLowerCase().split(' ')[0])) || null
        return { ...e, accountId: acc ? acc.id : null, accountName: acc ? acc.name : null, accountType: acc ? acc._type : null }
      })
      return res.status(200).json({ events: out })
    }
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e) {
    console.error('Outlook error:', e.message)
    return res.status(500).json({ error: e.message })
  }
}
