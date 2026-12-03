// Product knowledge: { action: 'list' | 'add' | 'delete' | 'search', title, text, id, query }
const { requireUser } = require('./_auth')
const kb = require('./_kb')

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireUser(req, res)
  if (!user) return
  const { action = 'list', title, text, id, query } = req.body || {}
  try {
    if (action === 'list') return res.status(200).json({ docs: await kb.listDocs(user.id) })
    if (action === 'add') return res.status(200).json(await kb.addDoc(user.id, { title, text }))
    if (action === 'delete') { await kb.deleteDoc(user.id, id); return res.status(200).json({ ok: true }) }
    if (action === 'search') return res.status(200).json(await kb.searchDocs(user.id, query))
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e) { return res.status(400).json({ error: e.message }) }
}
