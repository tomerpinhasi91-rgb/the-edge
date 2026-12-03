// On-demand buying-trigger scan for the signed-in rep (Lead Room → Trigger watch)
const { requireUser } = require('./_auth')
const { runTriggerScan } = require('./_triggers')

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireUser(req, res))) return

  const { profile = {}, exclude = [] } = req.body || {}
  try {
    const result = await runTriggerScan(profile, { exclude })
    return res.status(200).json(result)
  } catch (e) {
    console.error('Trigger scan error:', e.message)
    return res.status(500).json({ error: e.message })
  }
}
