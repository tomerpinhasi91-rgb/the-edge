// One serverless function for several endpoints (Vercel Hobby allows 12 functions per deployment).
// vercel.json rewrites /api/<name> → /api/connect?route=<name>, so the app's URLs don't change.
const ROUTES = {
  abn: () => require('./_r_abn'),
  'read-site': () => require('./_r_read-site'),
  push: () => require('./_r_push'),
  outlook: () => require('./_r_outlook'),
  'outlook-callback': () => require('./_r_outlook-callback'),
  health: () => require('./_r_health'),
  triggers: () => require('./_r_triggers'),
  'contacts-waterfall': () => require('./_r_contacts-waterfall'),
  chat: () => require('./_r_chat'),
  kb: () => require('./_r_kb'),
  gym: () => require('./_r_gym'),
}

module.exports = async function handler(req, res) {
  const route = (req.query && req.query.route) || ''
  const load = ROUTES[route]
  if (!load) return res.status(404).json({ error: 'Unknown route' })
  return load()(req, res)
}
