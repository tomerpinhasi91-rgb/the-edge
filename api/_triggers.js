// Buying-trigger scan: finds companies in the rep's territory showing events that usually come
// before an equipment purchase (new plant, capex, grants, new retail listings, hiring, acquisitions,
// regulation changes). Tuned by default for packaging automation sold to food manufacturers,
// but driven by the rep's profile so it works for other products too.
const { serper, claude, parseJSON } = require('./_shared')

const TRIGGER_TYPES = {
  approval:    { label: 'Development approval (new site)', weight: 4 },
  expansion:   { label: 'New plant / expansion', weight: 3 },
  investment:  { label: 'Capex / automation investment', weight: 3 },
  grant:       { label: 'Grant / funding', weight: 2 },
  retail:      { label: 'New retail listing / product launch', weight: 2 },
  hiring:      { label: 'Hiring production / packing roles', weight: 2 },
  acquisition: { label: 'Acquisition / new owner', weight: 2 },
  regulation:  { label: 'Regulation / compliance change', weight: 1 },
}

// Trade magazines and regional business press: they report plant investments, new lines and
// year-in-review roundups (often naming 10-20 projects in one article) well before general news.
const TRADE_PRESS = {
  'packagingnews.com.au': 'Packaging News',
  'foodanddrinkbusiness.com.au': 'Food & Drink Business',
  'foodmag.com.au': 'Food & Beverage Industry News',
  'foodprocessing.com.au': 'Food Processing',
  'insidefmcg.com.au': 'Inside FMCG',
  'manmonthly.com.au': "Manufacturers' Monthly",
  'ausfoodnews.com.au': 'Australian Food News',
  'foodtechbiz.com.au': 'Food Technology & Manufacturing',
  'businessnews.com.au': 'Business News (WA)',
  'indaily.com.au': 'InDaily (SA)',
}
const REGIONAL_PRESS = { 'Western Australia': 'businessnews.com.au', 'South Australia': 'indaily.com.au' }
const sitesOr = (domains) => '(' + domains.map(d => 'site:' + d).join(' OR ') + ')'

// Where a result came from, for the badge on each trigger card
function sourceOf(url = '') {
  const host = String(url).replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '').toLowerCase()
  if (!host) return ''
  if (host.endsWith('linkedin.com')) return 'LinkedIn'
  const hit = Object.keys(TRADE_PRESS).find(d => host === d || host.endsWith('.' + d))
  if (hit) return TRADE_PRESS[hit]
  if (/\.gov\.au$/.test(host)) return 'Government / planning'
  return host
}

// A headline that probably names several projects: worth reading in full, not just the snippet
const ROUNDUP = /billion|million|\$\d|round-?up|year in|top \d+|investments?|projects|expansions|new lines|plant investment/i

// Turn "WA & SA" / "WA, SA" / "Western Australia and South Australia" into search-friendly regions
const REGION_NAMES = { wa: 'Western Australia', sa: 'South Australia', nsw: 'New South Wales', vic: 'Victoria', qld: 'Queensland', tas: 'Tasmania', nt: 'Northern Territory', act: 'ACT' }
function regions(territory) {
  const parts = String(territory || 'WA, SA').split(/,|&|\/|\band\b/i).map(s => s.trim()).filter(Boolean)
  const out = parts.map(p => REGION_NAMES[p.toLowerCase()] || p)
  return (out.length ? out : ['Western Australia', 'South Australia']).slice(0, 3)
}

function buildQueries(profile) {
  const sector = (profile.targetMarket || 'food manufacturer').split(/[,;]/)[0].trim()
  const regs = regions(profile.territory)
  const q = []
  for (const r of regs) {
    q.push({ type: 'expansion',  kind: 'news',   tbs: 'qdr:m', q: `${sector} "new facility" OR expansion OR "new plant" ${r}` })
    q.push({ type: 'investment', kind: 'news',   tbs: 'qdr:m', q: `${sector} investment upgrade automation production line ${r}` })
  }
  const allRegs = regs.join(' OR ')
  // Development approvals: a new food plant shows up in planning decisions 6-12 months before equipment is ordered
  const PLANNING_SITES = { 'Western Australia': 'site:planning.wa.gov.au OR site:wa.gov.au', 'South Australia': 'site:plan.sa.gov.au OR site:sa.gov.au' }
  for (const r of regs.slice(0, 2)) {
    q.push({ type: 'approval', kind: 'search', tbs: 'qdr:m', q: `"development application" OR "development approval" OR "panel" food processing OR factory OR manufacturing facility ${r}` })
    if (PLANNING_SITES[r]) q.push({ type: 'approval', kind: 'search', tbs: 'qdr:m', q: `(${PLANNING_SITES[r]}) food OR processing OR manufacturing facility application` })
  }
  q.push({ type: 'grant',       kind: 'news',   tbs: 'qdr:m', q: `manufacturing grant awarded ${sector} ${allRegs}` })
  q.push({ type: 'retail',      kind: 'news',   tbs: 'qdr:m', q: `${sector} new product launch Coles OR Woolworths OR ALDI ${allRegs}` })
  q.push({ type: 'acquisition', kind: 'news',   tbs: 'qdr:m', q: `${sector} acquires OR acquisition OR "new owner" ${allRegs}` })
  q.push({ type: 'hiring',      kind: 'search', tbs: 'qdr:w', q: `${sector} hiring "production manager" OR "packing" OR "maintenance" ${allRegs}` })
  q.push({ type: 'regulation',  kind: 'news',   tbs: 'qdr:m', q: `FSANZ OR "packaging regulation" OR "labelling" food manufacturers Australia` })

  // Trade magazines (national, so the AI keeps only companies with sites in the territory)
  const trade = Object.keys(TRADE_PRESS).filter(d => !Object.values(REGIONAL_PRESS).includes(d))
  q.push({ type: 'press', kind: 'search', tbs: 'qdr:m', q: `${sitesOr(trade.slice(0, 4))} investment OR "new line" OR facility OR expansion OR plant` })
  q.push({ type: 'press', kind: 'search', tbs: 'qdr:m', q: `${sitesOr(trade.slice(4))} investment OR "new line" OR facility OR expansion OR automation` })
  q.push({ type: 'press', kind: 'search', tbs: 'qdr:m', q: `${sitesOr(trade)} ${regs.map(r => '"' + r + '"').join(' OR ')}` })
  const regional = regs.map(r => REGIONAL_PRESS[r]).filter(Boolean)
  if (regional.length) q.push({ type: 'press', kind: 'search', tbs: 'qdr:m', q: `${sitesOr(regional)} ${sector} OR food manufacturer expansion OR investment OR factory` })

  // LinkedIn posts: plant managers and owners post about new lines, commissioning and new sites
  const cities = regs.map(r => ({ 'Western Australia': 'Perth OR WA', 'South Australia': 'Adelaide OR SA' }[r] || r)).join(' OR ')
  q.push({ type: 'linkedin', kind: 'search', tbs: 'qdr:m', q: `site:linkedin.com/posts ("new line" OR commissioned OR "new facility" OR "new factory" OR expansion) food (${cities})` })
  q.push({ type: 'linkedin', kind: 'search', tbs: 'qdr:m', q: `site:linkedin.com/posts ("excited to announce" OR "proud to announce") ${sector} OR food manufacturing (${cities})` })
  return q.slice(0, 20)
}

const ARTICLE_RULES = (profile, exclude) => `Return ONLY a JSON array, no markdown:
[{"company":"exact company name","trigger":"${Object.keys(TRIGGER_TYPES).join('|')}","title":"one line","body":"2 sentences with the specific facts (numbers, dates, places)","why_it_matters":"1 sentence linking the event to what the rep sells","action":"one concrete next step this week","source_url":"the url of the matching result or article","date":"date or month of the event","location":"site and state, e.g. Canning Vale WA","in_territory":true}]
Rules:
- Only real, named companies that appear in the data (regulation items may use company "Industry-wide").
- "approval" = a planning/development application or approval for a new or expanded processing site — name the applicant company, the site and the stage (lodged/approved).
- A roundup article or [article] text can name many companies: list each relevant project as its own item.
- in_territory = true only if the project, site or plant is in ${regions(profile.territory).join(' or ')}. National companies count when the project is at a site in the territory.
- Skip companies already in the pipeline unless the news is a new plant, line or capex: ${exclude.slice(0, 40).join(', ') || 'none'}.
- Never invent facts or URLs.`

function finalise(parsed, max) {
  return (parsed || [])
    .filter(i => i && i.company && i.title && TRIGGER_TYPES[i.trigger])
    .map(i => ({ ...i, trigger_label: TRIGGER_TYPES[i.trigger].label, weight: TRIGGER_TYPES[i.trigger].weight, source_name: i.source_name || sourceOf(i.source_url) }))
    .sort((a, b) => (b.in_territory !== false) - (a.in_territory !== false) || b.weight - a.weight)
    .slice(0, max)
}

// Read the full text of an article (trade magazine, news, LinkedIn post) — lazy so tests can stub it
async function readArticle(url, maxChars = 7000, waitMs = 16000) {
  try {
    const { readSite } = require('./_r_read-site')
    const r = await Promise.race([readSite(url, maxChars), new Promise(res => setTimeout(() => res(null), waitMs))])
    return (r && r.text) ? { text: r.text, title: r.title || '' } : null
  } catch (e) { return null }
}

// profile: { targetMarket, territory, whatYouSell, company }
// exclude: company names already in the rep's pipeline (skipped unless the trigger is big news)
async function runTriggerScan(profile = {}, { exclude = [] } = {}) {
  const queries = buildQueries(profile)
  const batches = await Promise.all(queries.map(async (qq) => {
    const items = await serper(qq.q, { kind: qq.kind, num: 6, tbs: qq.tbs })
    return items.slice(0, 5).map(it => ({ type: qq.type, title: it.title || '', link: it.link || '', line: `[${qq.type}${sourceOf(it.link) ? ' · ' + sourceOf(it.link) : ''}] ${it.title} — ${it.date || 'recent'} — ${(it.snippet || '').slice(0, 220)} (url:${it.link})` }))
  }))

  const seen = new Set()
  const results = batches.flat().filter(r => { const k = r.line.slice(0, 90); if (seen.has(k)) return false; seen.add(k); return true })
  if (!results.length) return { items: [], scanned: queries.length }
  const lines = results.map(r => r.line)

  // Roundups in trade magazines name many projects; the snippet shows only one or two, so read the
  // full text of up to 2 of them
  const toRead = results.filter(r => r.type === 'press' && r.link && ROUNDUP.test(r.title)).slice(0, 2)
  const articles = (await Promise.all(toRead.map(async r => {
    const a = await readArticle(r.link, 6000, 10000)
    return a ? `[article · ${sourceOf(r.link)}] ${r.title} (url:${r.link})\n${a.text}` : ''
  }))).filter(Boolean)

  const sells = profile.whatYouSell || 'packaging automation equipment (tray sealers, flow wrappers, VFFS, weighing, case packing)'
  const system = `You are a B2B sales intelligence analyst. A rep sells ${sells} to ${profile.targetMarket || 'food manufacturers'} in ${regions(profile.territory).join(', ')}.
From the search results and articles, pick the events that make a company MORE LIKELY to buy what the rep sells soon.
${ARTICLE_RULES(profile, exclude)}
- Skip results outside the territory, outside the target market, or with no buying relevance.
- Max 10 items, strongest first. If nothing qualifies, return [].`

  const raw = await claude(system, 'Search results:\n' + lines.join('\n') + (articles.length ? '\n\nFull articles:\n' + articles.join('\n\n') : ''), { maxTokens: 4000, smart: true })
  const items = finalise(parseJSON(raw, true), 10)
  return { items, scanned: queries.length }
}

// Reads one article or post the rep found (trade magazine, LinkedIn, newsletter) and pulls out every
// company project in it. url and/or pasted text. Returns territory items first; the rest are flagged.
async function extractFromArticle(profile = {}, { url = '', text = '', exclude = [] } = {}) {
  let body = String(text || '').slice(0, 12000), title = ''
  if (url && body.length < 400) {
    const a = await readArticle(url, 12000)
    if (a) { body = (body ? body + '\n\n' : '') + a.text; title = a.title }
  }
  if (body.trim().length < 80) {
    const linkedin = /linkedin\.com/i.test(url)
    return { items: [], error: linkedin ? 'LinkedIn hides posts from outside readers — copy the post text and paste it in the box instead.' : 'Could not read that page — paste the article text instead.' }
  }
  const sells = profile.whatYouSell || 'packaging automation equipment (tray sealers, flow wrappers, VFFS, weighing, case packing)'
  const system = `You are a B2B sales intelligence analyst. A rep sells ${sells} to ${profile.targetMarket || 'food manufacturers'} in ${regions(profile.territory).join(', ')}.
The rep pasted one article or post. List every company project or event in it that could lead to buying what the rep sells (new plant, new line, capex, expansion, grant, acquisition, new product range, hiring), including ones outside the territory (flag them with in_territory false).
${ARTICLE_RULES(profile, [])}
- Use source_url "${url || ''}" for every item.
- Keep body to 1-2 short sentences. Max 20 items. If nothing qualifies, return [].`
  // Fast model: this is extraction, and reading the page already used part of the time budget
  const raw = await claude(system, (title ? 'Title: ' + title + '\n' : '') + body, { maxTokens: 5000 })
  const items = finalise(parseJSON(raw, true), 20).map(i => ({ ...i, source_url: i.source_url || url, source_name: i.source_name || sourceOf(url) || 'Pasted article' }))
  return { items, title }
}

// Per-account sweep query: company news plus trigger words, so nightly sweeps catch buying events
function accountSweepQuery(acc) {
  return `"${acc.name}" ${acc.location ? acc.location.split(',')[0] : ''} expansion OR investment OR facility OR contract OR appointed OR grant OR launch`
}

module.exports = { runTriggerScan, extractFromArticle, accountSweepQuery, sourceOf, buildQueries, TRIGGER_TYPES, TRADE_PRESS, regions }
