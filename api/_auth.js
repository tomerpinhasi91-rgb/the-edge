// Shared access checks. Files starting with _ are not exposed as routes on Vercel.
// The browser sends the signed-in user's Supabase session token; we ask Supabase who it belongs to.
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

const bearer = (req) => {
  const header = req.headers.authorization || req.headers.Authorization || ''
  return header.startsWith('Bearer ') ? header.slice(7) : ''
}

const adminList = () => (process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)

// Any signed-in user. Returns the Supabase user, or null after sending a 401.
async function requireUser(req, res) {
  const token = bearer(req)
  if (!token) { res.status(401).json({ error: 'Sign in required' }); return null }
  const apiKey = process.env.SUPABASE_SERVICE_KEY
  if (!apiKey) { res.status(500).json({ error: 'SUPABASE_SERVICE_KEY not configured' }); return null }
  const user = await getUser(token, apiKey)
  if (!user || !user.id) { res.status(401).json({ error: 'Session expired — sign in again' }); return null }
  return user
}

// Signed-in admin only. Returns the admin's email, or null after sending a 401/403.
async function requireAdmin(req, res) {
  const user = await requireUser(req, res)
  if (!user) return null
  const email = (user.email || '').toLowerCase()
  if (!email || !adminList().includes(email)) { res.status(403).json({ error: 'Admin only' }); return null }
  return email
}

// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>" when CRON_SECRET is set.
const isCron = (req) => !!process.env.CRON_SECRET && bearer(req) === process.env.CRON_SECRET

module.exports = { requireUser, requireAdmin, isCron }
