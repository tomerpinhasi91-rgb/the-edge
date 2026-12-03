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
  q.push({ type: 'regulation',  kind: 'news',   tbs: 'qdr:m', q: `FSANZ OR "packaging regulation" OR "labelling" food manufacturers Australia 2026` })
  return q.slice(0, 14)
}

// profile: { targetMarket, territory, whatYouSell, company }
// exclude: company names already in the rep's pipeline (skipped unless the trigger is big news)
async function runTriggerScan(profile = {}, { exclude = [] } = {}) {
  const queries = buildQueries(profile)
  const batches = await Promise.all(queries.map(async (qq) => {
    const items = await serper(qq.q, { kind: qq.kind, num: 6, tbs: qq.tbs })
    return items.slice(0, 5).map(it => `[${qq.type}] ${it.title} — ${it.date || 'recent'} — ${(it.snippet || '').slice(0, 220)} (url:${it.link})`)
  }))

  const seen = new Set()
  const lines = batches.flat().filter(l => { const k = l.slice(0, 90); if (seen.has(k)) return false; seen.add(k); return true })
  if (!lines.length) return { items: [], scanned: queries.length }

  const sells = profile.whatYouSell || 'packaging automation equipment (tray sealers, flow wrappers, VFFS, weighing, case packing)'
  const system = `You are a B2B sales intelligence analyst. A rep sells ${sells} to ${profile.targetMarket || 'food manufacturers'} in ${regions(profile.territory).join(', ')}.
From the search results, pick the events that make a company MORE LIKELY to buy what the rep sells soon.
Return ONLY a JSON array, no markdown:
[{"company":"exact company name from the data","trigger":"${Object.keys(TRIGGER_TYPES).join('|')}","title":"one line","body":"2 sentences with the specific facts (numbers, dates, places)","why_it_matters":"1 sentence linking the event to what the rep sells","action":"one concrete next step this week","source_url":"the url:... from the matching result","date":"date or month of the event"}]
Rules:
- Only real, named companies that appear in the data (regulation items may use company "Industry-wide").
- "approval" = a planning/development application or approval for a new or expanded processing site — name the applicant company, the site and the stage (lodged/approved).
- Skip results outside the territory, outside the target market, or with no buying relevance.
- Skip these companies already in the pipeline: ${exclude.slice(0, 40).join(', ') || 'none'}.
- Never invent facts or URLs. Max 8 items, strongest first. If nothing qualifies, return [].`

  const raw = await claude(system, 'Search results:\n' + lines.join('\n'), { maxTokens: 3000, smart: true })
  const parsed = parseJSON(raw, true) || []
  const items = parsed
    .filter(i => i && i.company && i.title && TRIGGER_TYPES[i.trigger])
    .map(i => ({ ...i, trigger_label: TRIGGER_TYPES[i.trigger].label, weight: TRIGGER_TYPES[i.trigger].weight }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 8)
  return { items, scanned: queries.length }
}

// Per-account sweep query: company news plus trigger words, so nightly sweeps catch buying events
function accountSweepQuery(acc) {
  return `"${acc.name}" ${acc.location ? acc.location.split(',')[0] : ''} expansion OR investment OR facility OR contract OR appointed OR grant OR launch`
}

module.exports = { runTriggerScan, accountSweepQuery, TRIGGER_TYPES, regions }
