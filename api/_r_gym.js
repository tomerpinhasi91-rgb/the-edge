// Sales Gym endpoint: { action: 'turn' | 'model' | 'score' | 'history' | 'session' | 'objections', setup, messages, repContext, id, refresh }
const { requireUser } = require('./_auth')
const gym = require('./_gym')

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireUser(req, res)
  if (!user) return
  const b = req.body || {}
  const args = { userId: user.id, setup: b.setup || {}, messages: (b.messages || []).slice(-30), repContext: String(b.repContext || '').slice(0, 3000) }
  try {
    switch (b.action) {
      case 'turn': return res.status(200).json(await gym.turn(args))
      case 'model': return res.status(200).json(await gym.modelAnswer(args))
      case 'score': return res.status(200).json(await gym.score(args))
      case 'history': return res.status(200).json({ sessions: await gym.history(user.id) })
      case 'session': return res.status(200).json(await gym.sessionDetail(user.id, b.id))
      case 'objections': return res.status(200).json(await gym.objections(user.id, { refresh: !!b.refresh }))
      case 'methods': return res.status(200).json({ items: await gym.getMethods(user.id) })
      case 'save_methods': return res.status(200).json({ items: await gym.saveMethods(user.id, b.items) })
      default: return res.status(400).json({ error: 'Unknown action' })
    }
  } catch (e) {
    console.error('Gym error:', e.message)
    return res.status(500).json({ error: e.message })
  }
}
