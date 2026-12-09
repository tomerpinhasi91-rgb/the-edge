// On-demand buying-trigger scan for the signed-in rep (Lead Room → Trigger watch)
const { requireUser } = require('./_auth')
const { runTriggerScan, extractFromArticle } = require('./_triggers')

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireUser(req, res))) return

  const { profile = {}, exclude = [], action, url = '', text = '' } = req.body || {}
  try {
    // A link or pasted post the rep found (magazine, LinkedIn, newsletter) → every project in it
    if (action === 'read') {
      if (!url && !text) return res.status(400).json({ error: 'Paste a link or the article text' })
      return res.status(200).json(await extractFromArticle(profile, { url: String(url).trim(), text, exclude }))
    }
    const result = await runTriggerScan(profile, { exclude })
    return res.status(200).json(result)
  } catch (e) {
    console.error('Trigger scan error:', e.message)
    return res.status(500).json({ error: e.message })
  }
}
