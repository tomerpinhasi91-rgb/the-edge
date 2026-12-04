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
// Words that don't identify a company
const NOISE = new Set(['pty', 'ltd', 'limited', 'the', 'and', 'co', 'company', 'australia', 'australian', 'group', 'holdings', 'trust', 'trustee', 'for', 'of', 'aust'])
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w && !NOISE.has(w))
// How much of the company's name appears in the registered name (0-1)
const overlap = (a, b) => { const A = words(a), B = new Set(words(b)); return A.length ? A.filter(w => B.has(w)).length / A.length : 0 }
const looksLikePerson = (n) => /^[A-Z' -]+,\s*[A-Z]/.test(String(n || '')) // "SURNAME, GIVEN NAMES"
const isCompany = (n) => /\b(PTY|LTD|LIMITED|INCORPORATED|INC|CO-OPERATIVE|COOPERATIVE)\b/i.test(String(n || ''))

// Best ACTIVE registered match for a company name. `state` should be where the COMPANY is
// (from research), not the rep's territory. Exported for the health check.
async function lookupByName(name, state) {
  let d = await abr('/json/MatchingNames.aspx?maxResults=20&name=' + encodeURIComponent(name))
  if (!d || (!d.Names && d.Message)) d = await abr('/json/MatchingNames.aspx?name=' + encodeURIComponent(name))
  const names = (d && Array.isArray(d.Names)) ? d.Names : []
  const want = toState(state)
  const ranked = names
    .filter(n => n.Abn && n.IsCurrent !== false && n.IsCurrent !== 0)
    .map(n => {
      let score = n.Score || 0
      if (n.NameType === 'Entity Name') score += 15         // the registered legal name, not an old trading name
      if (isCompany(n.Name)) score += 20                    // a company, not an individual
      if (looksLikePerson(n.Name)) score -= 40              // sole trader's personal name
      if (want && n.State === want) score += 10             // same state as the company
      score += Math.round(overlap(name, n.Name) * 20)       // name actually matches
      return { ...n, _score: score }
    })
    .sort((a, b) => b._score - a._score)
  if (!ranked.length) return { result: null, message: lastProblem || 'No ABN match for "' + name + '"' }

  // Check the top few: use the first one that is Active and clearly the same business
  let fallback = null
  const seenAbn = new Set()
  for (const cand of ranked) {
    if (seenAbn.has(cand.Abn)) continue
    seenAbn.add(cand.Abn)
    if (seenAbn.size > 4) break
    const det = await details(cand.Abn)
    if (!det) continue
    const nameFit = Math.max(overlap(name, det.entityName), ...det.businessNames.map(bn => overlap(name, bn)), overlap(name, cand.Name))
    det.matchScore = cand.Score || 0
    det.matchedName = cand.Name
    if (/active/i.test(det.status) && nameFit >= 0.5 && !(looksLikePerson(det.entityName) && isCompany(name))) {
      return { result: det, message: '', alternatives: ranked.filter(r => r.Abn !== cand.Abn).slice(0, 3).map(n => ({ abn: fmtAbn(n.Abn), name: n.Name, state: n.State, postcode: n.Postcode })) }
    }
    if (!fallback) fallback = { det, nameFit }
  }
  const why = fallback && !/active/i.test(fallback.det.status) ? 'only a ' + fallback.det.status.toLowerCase() + ' ABN found under this name' : 'no confident match — check abr.business.gov.au'
  return { result: null, message: why }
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
