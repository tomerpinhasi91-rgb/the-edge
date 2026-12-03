// Reads a company website as clean text so research uses what the company says about itself
// (products, sites, capacity, customers) instead of short Google snippets.
// Uses Jina Reader (works without a key; JINA_API_KEY raises limits) or Firecrawl if FIRECRAWL_API_KEY is set.
const { requireUser } = require('./_auth')
const { request } = require('./_shared')

async function readSite(url, maxChars = 4000) {
  const clean = /^https?:\/\//.test(url) ? url : 'https://' + url
  if (process.env.FIRECRAWL_API_KEY) {
    const r = await request('api.firecrawl.dev', '/v1/scrape', {
      method: 'POST', headers: { Authorization: 'Bearer ' + process.env.FIRECRAWL_API_KEY },
      body: { url: clean, formats: ['markdown'], onlyMainContent: true, timeout: 15000 }, timeoutMs: 20000
    })
    const md = r.ok && r.data && r.data.data && r.data.data.markdown
    if (md) return { source: 'firecrawl', text: tidy(md).slice(0, maxChars) }
  }
  const headers = { Accept: 'application/json', 'X-Retain-Images': 'none', 'X-Timeout': '12' }
  if (process.env.JINA_API_KEY) headers.Authorization = 'Bearer ' + process.env.JINA_API_KEY
  const r = await request('r.jina.ai', '/' + clean, { headers, timeoutMs: 18000 })
  const content = r.ok && r.data && r.data.data && r.data.data.content
  if (!content) return { source: 'jina', text: '', error: 'Could not read site (' + r.status + ')' }
  return { source: 'jina', title: r.data.data.title || '', text: tidy(content).slice(0, maxChars) }
}

// Drop link clutter, menus and blank lines so the useful words fit in the budget
function tidy(md) {
  return String(md)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .split('\n').map(l => l.trim()).filter(l => l.length > 25 || /^#/.test(l))
    .join('\n').replace(/\n{3,}/g, '\n\n')
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireUser(req, res))) return
  const { url, maxChars } = req.body || {}
  if (!url) return res.status(400).json({ error: 'url required' })
  try { return res.status(200).json(await readSite(url, Math.min(parseInt(maxChars || 4000, 10), 8000))) }
  catch (e) { return res.status(500).json({ error: e.message }) }
}
module.exports.readSite = readSite
