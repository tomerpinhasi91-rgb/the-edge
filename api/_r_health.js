// Admin-only service health check (Admin → Diagnostics). Previously this was a public debug page.
const { requireAdmin } = require('./_auth')
const { runHealthChecks } = require('./_health')

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (!(await requireAdmin(req, res))) return
  const checks = await runHealthChecks()
  const optional = {
    outlook: !!(process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET),
    abnLookup: !!process.env.ABN_GUID, apollo: !!process.env.APOLLO_API_KEY, lusha: !!process.env.LUSHA_API_KEY, prospeo: !!process.env.PROSPEO_API_KEY,
    firecrawl: !!process.env.FIRECRAWL_API_KEY, jinaKey: !!process.env.JINA_API_KEY,
    push: !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY), email: !!process.env.RESEND_API_KEY,
    cron: !!process.env.CRON_SECRET, sentry: !!process.env.VITE_SENTRY_DSN,
  }
  return res.status(200).json({ ok: checks.every(c => c.ok), checks, optional })
}
