// Contact waterfall: find the decision-makers at a company and get them verified emails.
//   1. Work out the company's email domain (given, or via Hunter)
//   2. Find named people on LinkedIn via Google (titles tuned to equipment buyers)
//   3. One Hunter domain search: listed emails + the company's email pattern
//   4. Hunter email-finder for anyone still missing an email (capped)
//   5. Hunter verifier on anything not already high-confidence (capped)
// Hunter credits are limited, so every paid step has a cap and the response reports what was used.
const { requireUser } = require('./_auth')
const { request, serper } = require('./_shared')

const DEFAULT_TITLES = ['Operations Manager', 'Production Manager', 'Plant Manager', 'Engineering Manager', 'General Manager', 'Managing Director', 'CEO', 'Procurement Manager', 'Maintenance Manager']
const MAX_FINDER = 4
const MAX_VERIFY = 4

const hunter = async (path) => {
  const key = process.env.HUNTER_API_KEY
  if (!key) return null
  const r = await request('api.hunter.io', path + (path.includes('?') ? '&' : '?') + 'api_key=' + key, { timeoutMs: 30000 })
  return r.ok && r.data ? r.data.data : null
}

const cleanDomain = (d) => String(d || '').replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].trim().toLowerCase()
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z\s]/g, '').trim()
const splitName = (name) => { const p = String(name || '').trim().split(/\s+/); return { first: p[0] || '', last: p.slice(1).join(' ') } }

// "Jane Smith - Operations Manager - Acme Foods | LinkedIn" → { name, title }
function parseLinkedIn(r, company) {
  if (!r.link || !r.link.includes('linkedin.com/in')) return null
  const parts = String(r.title || '').replace(/\s*\|\s*LinkedIn.*$/i, '').split(/\s[-–|]\s/)
  const name = (parts[0] || '').trim()
  if (!name || name.split(' ').length < 2 || name.length > 40) return null
  let title = (parts[1] || '').replace(/\s+at\s+.*$/i, '').trim()
  if (!title && r.snippet) title = r.snippet.split(/[·.]/)[0].slice(0, 80)
  const text = (r.title + ' ' + (r.snippet || '')).toLowerCase()
  const firstWord = String(company || '').toLowerCase().split(' ')[0]
  if (firstWord && firstWord.length > 2 && !text.includes(firstWord)) return null // not this company
  return { name, title, linkedin: r.link.split('?')[0], source: 'LinkedIn' }
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await requireUser(req, res))) return

  const { company = '', domain: givenDomain = '', people: givenPeople = [], discover = true, titles, maxFinder, maxVerify } = req.body || {}
  const finderCap = Math.min(MAX_FINDER, Number.isInteger(maxFinder) ? maxFinder : MAX_FINDER)
  const verifyCap = Math.min(MAX_VERIFY, Number.isInteger(maxVerify) ? maxVerify : MAX_VERIFY)
  if (!company && !givenDomain) return res.status(400).json({ error: 'company or domain required' })
  const used = { finder: 0, verify: 0, domainSearch: 0 }

  try {
    // 1. Domain + 3. domain search (one call does both when we only have a name)
    let domain = cleanDomain(givenDomain)
    used.domainSearch++
    const ds = await hunter('/v2/domain-search?limit=10&' + (domain ? 'domain=' + encodeURIComponent(domain) : 'company=' + encodeURIComponent(company)))
    if (!domain && ds && ds.domain) domain = ds.domain
    const listed = (ds && ds.emails) || []
    const pattern = (ds && ds.pattern) || ''

    // 2. LinkedIn discovery
    let people = (givenPeople || []).filter(p => p && p.name).map(p => ({ ...p }))
    if (discover) {
      const t = (Array.isArray(titles) && titles.length ? titles : DEFAULT_TITLES).slice(0, 6).map(x => `"${x}"`).join(' OR ')
      const results = await serper(`site:linkedin.com/in "${company || domain}" (${t})`, { num: 10 })
      for (const r of results) {
        const p = parseLinkedIn(r, company)
        if (!p) continue
        const existing = people.find(x => norm(x.name) === norm(p.name))
        if (existing) { existing.title = existing.title || p.title; existing.linkedin = existing.linkedin || p.linkedin }
        else people.push(p)
        if (people.length >= 6) break
      }
    }

    // Match people to emails Hunter already lists
    const matchListed = (p) => {
      const { first, last } = splitName(p.name)
      return listed.find(e => norm(e.first_name) === norm(first) && (!last || !e.last_name || norm(e.last_name) === norm(last.split(' ').pop())))
    }
    for (const p of people) {
      if (p.email) continue
      const m = matchListed(p)
      if (m) { p.email = m.value; p.confidence = m.confidence || 0; p.emailSource = 'Hunter directory'; if (!p.title && m.position) p.title = m.position; if (!p.linkedin && m.linkedin) p.linkedin = m.linkedin }
    }

    // Add senior people Hunter lists that we don't have yet (useful when LinkedIn found nobody)
    const SENIOR = /(manager|director|head|chief|ceo|coo|cfo|gm|general|owner|founder|engineer|operations|production|plant|procurement|purchasing)/i
    for (const e of listed) {
      if (people.length >= 6) break
      if (!e.first_name || !e.last_name) continue
      if (!SENIOR.test(e.position || '') && e.seniority !== 'senior' && e.seniority !== 'executive') continue
      const name = e.first_name + ' ' + e.last_name
      if (people.some(p => norm(p.name) === norm(name))) continue
      people.push({ name, title: e.position || '', linkedin: e.linkedin || '', email: e.value, confidence: e.confidence || 0, emailSource: 'Hunter directory', source: 'Hunter' })
    }

    // 4. Email finder for people still without an email
    if (domain) {
      const missing = people.filter(p => !p.email).slice(0, finderCap)
      await Promise.all(missing.map(async (p) => {
        const { first, last } = splitName(p.name)
        if (!first || !last) return
        used.finder++
        const f = await hunter('/v2/email-finder?domain=' + encodeURIComponent(domain) + '&first_name=' + encodeURIComponent(first) + '&last_name=' + encodeURIComponent(last))
        if (f && f.email) { p.email = f.email; p.confidence = f.score || 0; p.emailSource = 'Hunter finder' }
      }))
    }

    // 5. Verify anything below 90% confidence
    const toVerify = people.filter(p => p.email && !p.verification && (p.confidence || 0) < 90).slice(0, verifyCap)
    await Promise.all(toVerify.map(async (p) => {
      used.verify++
      const v = await hunter('/v2/email-verifier?email=' + encodeURIComponent(p.email))
      if (v && v.status) { p.verification = v.status; if (v.status === 'valid' && v.score) p.confidence = Math.max(p.confidence || 0, v.score) }
    }))
    for (const p of people) if (p.email && !p.verification && (p.confidence || 0) >= 90) p.verification = 'high-confidence'

    return res.status(200).json({ domain, pattern, people, used })
  } catch (e) {
    console.error('Waterfall error:', e.message)
    return res.status(500).json({ error: e.message })
  }
}
