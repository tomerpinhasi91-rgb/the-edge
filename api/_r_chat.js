// Chat endpoint: { action: 'send' | 'history' | 'clear', messages, repContext, mode, practice }
const { requireUser } = require('./_auth')
const chat = require('./_chat')

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireUser(req, res)
  if (!user) return
  const { action = 'send', messages = [], repContext = '', mode, practice } = req.body || {}
  try {
    if (action === 'history') return res.status(200).json({ messages: await chat.loadHistory(user.id) })
    if (action === 'clear') { await chat.clearHistory(user.id); return res.status(200).json({ ok: true }) }

    const out = await chat.chatTurn({ userId: user.id, messages, repContext, mode, practice })
    // Remember the conversation (text only) so it carries across phone and laptop — practice sessions aren't kept
    if (mode !== 'practice') {
      const saved = [...messages.map(chat.textOnly), { role: 'assistant', content: out.reply }]
      chat.saveHistory(user.id, saved).catch(() => {})
    }
    return res.status(200).json(out)
  } catch (e) {
    console.error('Chat error:', e.message)
    return res.status(500).json({ error: e.message })
  }
}
