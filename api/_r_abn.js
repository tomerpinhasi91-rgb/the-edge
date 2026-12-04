// ABN Lookup (free Australian Government web service). Needs ABN_GUID in Vercel:
// register at https://abr.business.gov.au/Tools/WebServices — the GUID arrives by email.
// POST { name, state? } → best matching active entity with ABN, legal name, status, state, postcode
// POST { abn }          → full details for that ABN
const { requireUser } = require('./_auth')
const { request } = require('./_shared')

const STATES = { 'western australia': 'WA', 'south australia': 'SA', 'new south wales': 'NSW', victoria: 'VIC', queensland: 'QLD', tasmania: 'TAS', 'northern territory': 'NT', 'australian capital territory': 'ACT' }
const toState = (s) => { const t = String(s || '').toLowerCase(); for (const [k, v] of Object.entries(STATES)) if (t.includes(k)) return v; const m = t.toUpperCase().match(/\b(WA|SA|NSW|VIC|QLD|TAS|NT|ACT)\b/); return m ? m[1] : '' }

// The service answers JSONP: callback({...}). Strip the wrapper.
// Remembers the last problem so the app can show why a lookup failed instead of failing silently.
let lastProblem = ''
const guid = () => String(process.env.ABN_GUID || '').replace(/[\s"'{}]/g, '')
async function abr(path) {
  lastProblem = ''
  const r = await request('abr.business.gov.au', path + '&callback=cb&guid=' + encodeURIComponent(guid()), { timeoutMs: 12000 })
  if (!r.ok) { lastProblem = 'ABN Lookup replied HTTP ' + r.status; return null }
  const text = r.data && r.data.raw !== undefined ? r.data.raw : null
  if (text == null) return r.data // already JSON (unlikely)
  const m = String(text).match(/^[\s\S]*?cb\(([\s\S]*)\)\s*;?\s*$/)
  try {
    const d = JSON.parse(m ? m[1] : text)
    if (d && d.Message) lastProblem = 'ABN Lookup says: ' + d.Message
    return d
  } catch (e) { lastProblem = 'Unexpected reply: ' + String(text).slice(0, 120); return null }
}

const fmtAbn = (a) => String(a || '').replace(/\D/g, '').replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4')

async function details(abn) {
  const d = await abr('/json/AbnDetails.aspx?abn=' + encodeURIComponent(String(abn).replace(/\D/g, '')))
  if (!d || !d.Abn) return null
  return {
    abn: fmtAbn(d.Abn), entityName: d.EntityName || '', status: d.AbnStatus || '', statusFrom: d.AbnStatusEffectiveFrom || '',
    entityType: d.EntityTypeName || '', gst: d.Gst || '', state: d.AddressState || '', postcode: d.AddressPostcode || '',
    businessNames: Array.isArray(d.BusinessName) ? d.BusinessName.slice(0, 5) : []
  }
}

// Best active match for a company name (state breaks ties). Exported for the health check.
async function lookupByName(name, state) {
  let d = await abr('/json/MatchingNames.aspx?maxResults=10&name=' + encodeURIComponent(name))
  // Retry without the extra parameter in case the service rejects it
  if (!d || (!d.Names && d.Message)) d = await abr('/json/MatchingNames.aspx?name=' + encodeURIComponent(name))
  const names = (d && Array.isArray(d.Names)) ? d.Names : []
  const want = toState(state)
  const ranked = names
    .filter(n => n.Abn && n.IsCurrent !== false && n.IsCurrent !== 0)
    .map(n => ({ ...n, _score: (n.Score || 0) + (want && n.State === want ? 15 : 0) }))
    .sort((a, b) => b._score - a._score)
  if (!ranked.length) return { result: null, message: lastProblem || 'No ABN match for "' + name + '"' }
  const best = await details(ranked[0].Abn)
  if (best) best.matchScore = ranked[0].Score || 0
  return {
    result: best, message: best ? '' : lastProblem,
    alternatives: ranked.slice(1, 4).map(n => ({ abn: fmtAbn(n.Abn), name: n.Name, state: n.State, postcode: n.Postcode }))
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireUser(req, res))) return
  if (!guid()) return res.status(200).json({ configured: false })

  const { name, state, abn } = req.body || {}
  try {
    if (abn) { const result = await details(abn); return res.status(200).json({ configured: true, result, message: result ? '' : lastProblem }) }
    if (!name) return res.status(400).json({ error: 'name or abn required' })
    return res.status(200).json({ configured: true, ...(await lookupByName(name, state)) })
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }
}
module.exports.lookupByName = lookupByName
