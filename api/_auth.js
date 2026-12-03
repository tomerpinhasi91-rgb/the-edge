// Shared check for admin-only endpoints. Files starting with _ are not exposed as routes on Vercel.
// The browser sends the signed-in user's Supabase session token; we ask Supabase who it belongs to
// and only allow emails listed in the ADMIN_EMAILS env var.
const https = require('https')

const SUPABASE_HOST = 'gevhkkgywtdqppsqnhqq.supabase.co'

function getUser(token, apiKey) {
  return new Promise((resolve) => {
    const req = https.request({
      hostname: SUPABASE_HOST, path: '/auth/v1/user', method: 'GET',
      headers: { Authorization: 'Bearer ' + token, apikey: apiKey }
    }, (res) => {
      let raw = ''
      res.on('data', c => raw += c)
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve(null)
        try { resolve(JSON.parse(raw)) } catch (e) { resolve(null) }
      })
    })
    req.on('error', () => resolve(null))
    req.end()
  })
}

// Returns the admin's email, or null after sending a 401/403 response.
async function requireAdmin(req, res) {
  const header = req.headers.authorization || req.headers.Authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token) { res.status(401).json({ error: 'Sign in required' }); return null }

  const apiKey = process.env.SUPABASE_SERVICE_KEY
  if (!apiKey) { res.status(500).json({ error: 'SUPABASE_SERVICE_KEY not configured' }); return null }

  const user = await getUser(token, apiKey)
  const email = (user && user.email || '').toLowerCase()
  const admins = (process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
  if (!email || !admins.includes(email)) { res.status(403).json({ error: 'Admin only' }); return null }
  return email
}

module.exports = { requireAdmin }
