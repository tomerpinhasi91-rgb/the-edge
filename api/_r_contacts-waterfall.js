// Contact waterfall: find the decision-makers at a company and get them verified emails.
// Credits are scarce (Hunter free = 50/month), so the order is cheapest-first:
//   0. Cache: anything we already paid for (per company, 90 days) is reused for free
//   1. Hunter email-count (free) → skip the paid domain search when Hunter knows nobody there
//   2. Hunter domain search, max 3 senior emails (1 credit per email returned) → also gives the
//      company's email pattern, e.g. {first}.{last}
//   3. LinkedIn via Google (Serper) for named decision-makers
//   4. Pattern guess (free) for everyone still without an email
//   5. Paid finders only where the pattern is unknown: Prospeo (charged only when it finds a
//      verified email) → Hunter finder → Apollo / Lusha (optional)
//   6. Verify (0.5 credit) only the few that need it
// Hunter's own credit balance (free API call) switches Hunter off when it is nearly used up.
const { requireUser } = require('./_auth')
const shared = require('./_shared')
const { request, serper } = shared

const DEFAULT_TITLES = ['Operations Manager', 'Production Manager', 'Plant Manager', 'Engineering Manager', 'General Manager', 'Managing Director', 'CEO', 'Procurement Manager', 'Maintenance Manager']
const MAX_FINDER = 2
const MAX_VERIFY = 2
const DOMAIN_SEARCH_LIMIT = 3 // Hunter charges 1 credit per email returned
const HUNTER_RESERVE = 3      // stop using Hunter when fewer credits than this are left
const CACHE_DAYS = 90

const hunter = async (path) => {
  const key = process.env.HUNTER_API_KEY
  if (!key) return null
  const r = await request('api.hunter.io', path + (path.includes('?') ? '&' : '?') + 'api_key=' + key, { timeoutMs: 30000 })
  return r.ok && r.data ? r.data.data : null
}

// Hunter credits left this month (the account call itself is free). null = unknown → assume OK.
async function hunterCredits() {
  if (!process.env.HUNTER_API_KEY) return 0
  const a = await hunter('/v2/account')
  const rq = a && a.requests
  if (!rq) return null
  const c = rq.credits || rq.searches
  return c && typeof c.available === 'number' ? Math.max(0, Math.round(c.available - (c.used || 0))) : null
}

// Prospeo: only charged when it returns a verified email (misses and repeats within 90 days are free)
async function prospeo(first, last, domain, company) {
  if (!process.env.PROSPEO_API_KEY) return null
  const r = await request('api.prospeo.io', '/enrich-person', {
    method: 'POST', headers: { 'X-KEY': process.env.PROSPEO_API_KEY, 'Content-Type': 'application/json' },
    body: { only_verified_email: true, data: { first_name: first, last_name: last, company_website: domain, ...(company ? { company_name: company } : {}) } }, timeoutMs: 25000,
  })
  const p = r.ok && r.data && r.data.person
  const em = p && p.email
  if (!em || !em.email || em.email.includes('*')) return null
  return { email: em.email, verified: String(em.status || '').toUpperCase() === 'VERIFIED', free: !!r.data.free_enrichment }
}

// Build an email from the company's pattern, e.g. "{first}.{l}" → jane.s@acme.com.au
function fromPattern(pattern, domain, name) {
  if (!pattern || !domain) return ''
  const { first, last } = splitName(name)
  const f = norm(first).replace(/\s/g, ''), l = norm(String(last).split(' ').pop()).replace(/\s/g, '')
  if (!f || (!l && /\{l/.test(pattern))) return ''
  const local = pattern.replace(/\{first\}/g, f).replace(/\{last\}/g, l).replace(/\{f\}/g, f[0] || '').replace(/\{l\}/g, l[0] || '')
  return /[{}]/.test(local) ? '' : local + '@' + domain
}

// Per-user cache in the private integrations table (best effort: a failure just means no cache)
const cacheKey = (...parts) => parts.map(x => norm(x).replace(/\s+/g, '.')).join(':')
async function cacheGet(userId, key) {
  try {
    const r = await shared.sbGet('/rest/v1/integrations?select=data,updated_at&provider=eq.contact_cache&user_id=eq.' + encodeURIComponent(userId) + '&key=eq.' + encodeURIComponent(key))
    const row = r.ok && Array.isArray(r.data) && r.data[0]
    if (!row || Date.now() - new Date(row.updated_at).getTime() > CACHE_DAYS * 864e5) return null
    return row.data
  } catch (e) { return null }
}
const cachePut = (userId, key, data) => shared.integrationsPut(userId, 'contact_cache', key, data).catch(() => {})

// Optional providers — only used when their key is set in Vercel
const apollo = async (path, body) => {
  if (!process.env.APOLLO_API_KEY) return null
  const r = await request('api.apollo.io', path, { method: 'POST', headers: { 'x-api-key': process.env.APOLLO_API_KEY, 'Cache-Control': 'no-cache' }, body: body || {}, timeoutMs: 20000 })
  return r.ok ? r.data : null
}
const lusha = async (q) => {
  if (!process.env.LUSHA_API_KEY) return null
  const r = await request('api.lusha.com', '/v2/person?' + new URLSearchParams(q), { headers: { api_key: process.env.LUSHA_API_KEY }, timeoutMs: 20000 })
  return r.ok ? r.data : null
}
const APOLLO_MAX = 3, LUSHA_MAX = 2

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
  const user = await requireUser(req, res)
  if (!user) return
  const uid = user.id || 'anon'

  // Which optional providers are switched on (lets the app show the right buttons)
  if (req.body && req.body.statusOnly) {
    const credits = req.body.withCredits ? await hunterCredits() : undefined
    return res.status(200).json({ providers: { hunter: !!process.env.HUNTER_API_KEY, lusha: !!process.env.LUSHA_API_KEY, apollo: !!process.env.APOLLO_API_KEY, prospeo: !!process.env.PROSPEO_API_KEY }, credits: { hunter: credits } })
  }

  // Email for one chosen person: cache → Prospeo (free on a miss) → Hunter finder → Lusha → pattern
  if (req.body && req.body.emailOnly) {
    const domain = cleanDomain(req.body.domain)
    if (!domain) return res.status(400).json({ error: "Add the company's website first (Edit), so we know their email domain" })
    const p = { ...((req.body.people || [])[0] || {}) }
    const { first, last } = splitName(p.name)
    if (!first || !last) return res.status(400).json({ error: 'Need a first and last name' })
    const used = { finder: 0, prospeo: 0, lusha: 0, verify: 0, cached: 0 }
    const key = cacheKey('email', domain, p.name)
    const hit = await cacheGet(uid, key)
    if (hit && hit.email) { used.cached++; return res.status(200).json({ people: [{ ...p, ...hit }], used, credits: { hunter: null } }) }

    let credits = await hunterCredits()
    const hunterOk = () => !!process.env.HUNTER_API_KEY && (credits === null || credits >= HUNTER_RESERVE)
    if (process.env.PROSPEO_API_KEY) {
      used.prospeo++
      const r = await prospeo(first, last, domain, req.body.company)
      if (r) { p.email = r.email; p.confidence = r.verified ? 95 : 75; p.emailSource = 'Prospeo'; if (r.verified) p.verification = 'valid' }
    }
    if (!p.email && hunterOk()) {
      used.finder++
      const f = await hunter('/v2/email-finder?domain=' + encodeURIComponent(domain) + '&first_name=' + encodeURIComponent(first) + '&last_name=' + encodeURIComponent(last))
      if (f && f.email) {
        p.email = f.email; p.confidence = f.score || 0; p.emailSource = 'Hunter'
        if (credits !== null) credits--
        if (f.verification && f.verification.status) p.verification = f.verification.status // verification comes with the find
      }
    }
    if (!p.email && process.env.LUSHA_API_KEY) {
      used.lusha++
      const d = await lusha({ firstName: first, lastName: last, companyDomain: domain })
      const data = d && d.contact && d.contact.data
      const em = data && ((data.emailAddresses || []).find(e => e.emailType === 'work') || (data.emailAddresses || [])[0])
      if (em) { p.email = em.email || em.address; p.confidence = 80; p.emailSource = 'Lusha' }
      const nums = (data && data.phoneNumbers) || []
      const best = nums.find(n => n.phoneType === 'Mobile' && !n.doNotCall) || nums.find(n => !n.doNotCall)
      if (best && !p.phone) { p.phone = best.number; p.phoneType = best.phoneType } // Lusha returned it anyway — keep it
    }
    if (!p.email) {
      // Last resort: the company's known pattern (free)
      const dom = await cacheGet(uid, cacheKey('domain', domain))
      const guess = fromPattern((dom && dom.pattern) || req.body.pattern, domain, p.name)
      if (guess) { p.email = guess; p.confidence = 60; p.emailSource = 'Pattern guess'; p.verification = 'pattern' }
    }
    if (p.email && !p.verification && (p.confidence || 0) < 90 && hunterOk()) {
      used.verify++
      const v = await hunter('/v2/email-verifier?email=' + encodeURIComponent(p.email))
      if (v && v.status) { p.verification = v.status; if (v.status === 'valid' && v.score) p.confidence = Math.max(p.confidence || 0, v.score) }
    } else if (p.email && !p.verification) p.verification = 'high-confidence'
    if (p.email && p.emailSource !== 'Pattern guess') cachePut(uid, key, { email: p.email, confidence: p.confidence, emailSource: p.emailSource, verification: p.verification })
    return res.status(200).json({ people: [p], used, credits: { hunter: credits } })
  }

  // Mobile numbers only (Lusha), for the people the rep picks — one click, one person, no Hunter credits
  if (req.body && req.body.phonesOnly) {
    if (!process.env.LUSHA_API_KEY) return res.status(400).json({ error: 'Mobile lookups are not set up (LUSHA_API_KEY missing)' })
    const domain = cleanDomain(req.body.domain)
    if (!domain) return res.status(400).json({ error: "Add the company's website first (Edit), so Lusha knows which company" })
    const people = (req.body.people || []).filter(p => p && p.name).slice(0, LUSHA_MAX).map(p => ({ ...p }))
    let used = 0
    for (const p of people) {
      const { first, last } = splitName(p.name)
      if (!first || !last) continue
      used++
      const d = await lusha({ firstName: first, lastName: last, companyDomain: domain })
      const data = d && d.contact && d.contact.data
      if (!data) continue
      const nums = data.phoneNumbers || []
      const best = nums.find(n => n.phoneType === 'Mobile' && !n.doNotCall) || nums.find(n => !n.doNotCall)
      if (best) { p.phone = best.number; p.phoneType = best.phoneType }
      if (!p.email) { const em = (data.emailAddresses || []).find(e => e.emailType === 'work') || (data.emailAddresses || [])[0]; if (em) { p.email = em.email || em.address; p.emailSource = 'Lusha' } }
    }
    return res.status(200).json({ people, used: { lusha: used } })
  }

  const { company = '', domain: givenDomain = '', people: givenPeople = [], discover = true, titles, maxFinder, maxVerify, phones = false } = req.body || {}
  const finderCap = Math.min(MAX_FINDER, Number.isInteger(maxFinder) ? maxFinder : MAX_FINDER)
  const verifyCap = Math.min(MAX_VERIFY, Number.isInteger(maxVerify) ? maxVerify : MAX_VERIFY)
  if (!company && !givenDomain) return res.status(400).json({ error: 'company or domain required' })
  const used = { finder: 0, verify: 0, domainSearch: 0, apollo: 0, lusha: 0, prospeo: 0, cached: 0, patternGuesses: 0 }

  try {
    let credits = await hunterCredits()
    const hunterOk = () => !!process.env.HUNTER_API_KEY && (credits === null || credits >= HUNTER_RESERVE)
    const spend = (n) => { if (credits !== null) credits = Math.max(0, credits - n) }

    // 0-2. Company emails + pattern: cache first, then a small, senior-only Hunter domain search
    let domain = cleanDomain(givenDomain)
    let cached = await cacheGet(uid, cacheKey('domain', domain || company))
    let listed = [], pattern = ''
    if (cached) { used.cached++; listed = cached.listed || []; pattern = cached.pattern || ''; domain = domain || cached.domain || '' }
    else if (hunterOk()) {
      // Free check first: does Hunter know anyone at this domain?
      let worth = true
      if (domain) {
        const cnt = await hunter('/v2/email-count?domain=' + encodeURIComponent(domain))
        if (cnt && typeof cnt.total === 'number' && cnt.total === 0) worth = false
      }
      if (worth) {
        used.domainSearch++
        const ds = await hunter('/v2/domain-search?type=personal&seniority=senior,executive&limit=' + DOMAIN_SEARCH_LIMIT + '&' + (domain ? 'domain=' + encodeURIComponent(domain) : 'company=' + encodeURIComponent(company)))
        if (!domain && ds && ds.domain) domain = ds.domain
        listed = ((ds && ds.emails) || []).map(e => ({ first_name: e.first_name, last_name: e.last_name, value: e.value, confidence: e.confidence, position: e.position, seniority: e.seniority, linkedin: e.linkedin }))
        pattern = (ds && ds.pattern) || ''
        spend(listed.length)
      }
      const entry = { domain, pattern, listed }
      if (domain) cachePut(uid, cacheKey('domain', domain), entry)
      if (company) cachePut(uid, cacheKey('domain', company), entry)
    }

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

    // Anything we already found for these people before (free)
    if (domain) await Promise.all(people.filter(p => !p.email).map(async (p) => {
      const hit = await cacheGet(uid, cacheKey('email', domain, p.name))
      if (hit && hit.email) { Object.assign(p, hit); used.cached++ }
    }))

    // 4. Pattern guess (free) — when Hunter told us the company's email format
    if (domain && pattern) for (const p of people) {
      if (p.email) continue
      const guess = fromPattern(pattern, domain, p.name)
      if (guess) { p.email = guess; p.confidence = 60; p.emailSource = 'Pattern guess'; p.verification = 'pattern'; used.patternGuesses++ }
    }

    // 5. Paid finders only for people we still have nothing for (pattern unknown)
    if (domain) {
      const missing = people.filter(p => !p.email).slice(0, finderCap)
      await Promise.all(missing.map(async (p) => {
        const { first, last } = splitName(p.name)
        if (!first || !last) return
        if (process.env.PROSPEO_API_KEY) {
          used.prospeo++
          const r = await prospeo(first, last, domain, company)
          if (r) { p.email = r.email; p.confidence = r.verified ? 95 : 75; p.emailSource = 'Prospeo'; if (r.verified) p.verification = 'valid'; return }
        }
        if (!hunterOk()) return
        used.finder++
        const f = await hunter('/v2/email-finder?domain=' + encodeURIComponent(domain) + '&first_name=' + encodeURIComponent(first) + '&last_name=' + encodeURIComponent(last))
        if (f && f.email) { spend(1); p.email = f.email; p.confidence = f.score || 0; p.emailSource = 'Hunter finder'; if (f.verification && f.verification.status) p.verification = f.verification.status }
      }))
    }

    // 4b. Apollo (optional): find more decision-makers when we have few, and emails Hunter missed
    if (process.env.APOLLO_API_KEY && domain) {
      if (people.length < 3) {
        const t = (Array.isArray(titles) && titles.length ? titles : DEFAULT_TITLES).slice(0, 6)
        const qs = 'q_organization_domains_list[]=' + encodeURIComponent(domain) + '&per_page=10&' + t.map(x => 'person_titles[]=' + encodeURIComponent(x)).join('&')
        const found = await apollo('/api/v1/mixed_people/api_search?' + qs)
        const ids = ((found && found.people) || []).filter(p => p.id && p.has_email !== false).slice(0, APOLLO_MAX).map(p => ({ id: p.id }))
        if (ids.length) {
          used.apollo += ids.length
          const m = await apollo('/api/v1/people/bulk_match', { details: ids, reveal_personal_emails: false })
          for (const x of ((m && m.matches) || [])) {
            if (!x || !x.first_name || !x.last_name) continue
            const name = x.first_name + ' ' + x.last_name
            if (people.some(p => norm(p.name) === norm(name))) continue
            people.push({ name, title: x.title || '', linkedin: x.linkedin_url || '', email: x.email || '', confidence: x.email_status === 'verified' ? 95 : 70, verification: x.email_status === 'verified' ? 'valid' : undefined, emailSource: 'Apollo', source: 'Apollo' })
          }
        }
      }
      const noEmail = people.filter(p => !p.email).slice(0, APOLLO_MAX)
      await Promise.all(noEmail.map(async (p) => {
        const { first, last } = splitName(p.name)
        if (!first || !last) return
        used.apollo++
        const m = await apollo('/api/v1/people/match', { first_name: first, last_name: last, domain, reveal_personal_emails: false })
        const x = m && m.person
        if (x && x.email) { p.email = x.email; p.confidence = x.email_status === 'verified' ? 95 : 70; p.emailSource = 'Apollo'; if (x.email_status === 'verified') p.verification = 'valid' }
        if (x && !p.linkedin && x.linkedin_url) p.linkedin = x.linkedin_url
        if (x && !p.title && x.title) p.title = x.title
      }))
    }

    // 4c. Lusha (optional, only when phone numbers are asked for): mobiles and direct lines
    if (phones && process.env.LUSHA_API_KEY && domain) {
      const targets = people.filter(p => !p.phone).slice(0, LUSHA_MAX)
      await Promise.all(targets.map(async (p) => {
        const { first, last } = splitName(p.name)
        if (!first || !last) return
        used.lusha++
        const d = await lusha({ firstName: first, lastName: last, companyDomain: domain })
        const data = d && d.contact && d.contact.data
        if (!data) return
        const nums = data.phoneNumbers || []
        const best = nums.find(n => n.phoneType === 'Mobile' && !n.doNotCall) || nums.find(n => !n.doNotCall)
        if (best) { p.phone = best.number; p.phoneType = best.phoneType }
        if (!p.email) {
          const em = (data.emailAddresses || []).find(e => e.emailType === 'work') || (data.emailAddresses || [])[0]
          if (em) { p.email = em.email || em.address; p.confidence = 80; p.emailSource = 'Lusha' }
        }
      }))
    }

    // 6. Verify (0.5 credit each) only what needs it: unverified finds first, then the top pattern guess
    const toVerify = [
      ...people.filter(p => p.email && !p.verification && (p.confidence || 0) < 90),
      ...people.filter(p => p.verification === 'pattern'),
    ].slice(0, verifyCap)
    if (hunterOk()) await Promise.all(toVerify.map(async (p) => {
      used.verify++
      const v = await hunter('/v2/email-verifier?email=' + encodeURIComponent(p.email))
      if (v && v.status) { spend(0.5); p.verification = v.status; if (v.status === 'valid' && v.score) p.confidence = Math.max(p.confidence || 0, v.score) }
    }))
    for (const p of people) if (p.email && !p.verification && (p.confidence || 0) >= 90) p.verification = 'high-confidence'

    // Remember paid-for emails so they are never paid for again
    if (domain) for (const p of people) {
      if (p.email && p.emailSource && !/Pattern|cache/i.test(p.emailSource) && p.name) cachePut(uid, cacheKey('email', domain, p.name), { email: p.email, confidence: p.confidence, emailSource: p.emailSource, verification: p.verification })
    }

    return res.status(200).json({ domain, pattern, people, used, credits: { hunter: credits }, providers: { lusha: !!process.env.LUSHA_API_KEY, apollo: !!process.env.APOLLO_API_KEY, prospeo: !!process.env.PROSPEO_API_KEY } })
  } catch (e) {
    console.error('Waterfall error:', e.message)
    return res.status(500).json({ error: e.message })
  }
}
