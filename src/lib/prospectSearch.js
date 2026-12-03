// Prospect Finder search: find real operating businesses, not government pages, research, news or lists.
//   1. Company-style Google queries with exclusions (no .gov.au/.edu.au/.org.au, PDFs, jobs, news)
//   2. Two Google Maps searches (the most reliable source of real businesses)
//   3. Hard filters: blocked domains, URL patterns and title patterns
//   4. A quick AI check (fast, cheap model) of every remaining result: is this an actual business
//      that matches what was searched? Drops cafés when you asked for manufacturers, and so on.
import { serperSearch, serperMapsSearch, callAI, extractJSON } from './ai'

// Never company homepages
const BLOCK_DOMAINS = [
  // directories, social, jobs
  'linkedin.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'youtube.com', 'tiktok.com', 'pinterest.', 'reddit.com', 'quora.com', 'wikipedia.org',
  'yellowpages.com.au', 'truelocal.com.au', 'localsearch.com.au', 'hotfrog.com.au', 'startlocal.com.au', 'aussieweb.com.au', 'cylex', 'brownbook.net', 'yelp.com', 'word-of-mouth.com.au', 'oneflare', 'hipages', 'serviceseeking', 'airtasker', 'whereis.com',
  'seek.com.au', 'indeed.com', 'glassdoor.', 'jora.com', 'careerone', 'adzuna', 'ziprecruiter',
  // company data / lead databases
  'dnb.com', 'zoominfo.com', 'crunchbase.com', 'rocketreach.co', 'apollo.io', 'kompass.com', 'opencorporates', 'abr.business.gov.au', 'connectweb', 'ibisworld.com', 'statista.com', 'mordorintelligence', 'grandviewresearch', 'researchandmarkets', 'marketresearch', 'imarcgroup', 'expertmarketresearch', 'globaldata', 'euromonitor', 'mintel', 'businessesforsale', 'seekbusiness', 'bizbuysell', 'commercialrealestate.com.au', 'realestate.com.au', 'domain.com.au', 'businessforsale', 'bsale.com.au',
  // news & trade media
  'abc.net.au', 'news.com.au', 'smh.com.au', 'theage.com.au', 'afr.com', 'theaustralian.com.au', 'theguardian.com', 'sbs.com.au', '9news.com.au', '7news.com.au', 'perthnow.com.au', 'watoday.com.au', 'adelaidenow.com.au', 'businessnews.com.au', 'smartcompany.com.au', 'insidefmcg.com.au', 'foodprocessing.com.au', 'foodmag.com.au', 'ausfoodnews.com.au', 'foodanddrinkbusiness.com.au', 'foodnavigator', 'foodbev', 'packagingnews', 'pkn.com.au', 'manmonthly.com.au', 'theleadsouthaustralia', 'medium.com', 'substack.com',
  // marketplaces / delivery apps
  'amazon.', 'ebay.', 'gumtree', 'alibaba.com', 'made-in-china', 'tradeindia', 'indiamart', 'ubereats', 'doordash', 'menulog', 'deliveroo', 'tripadvisor', 'zomato', 'opentable', 'broadsheet.com.au', 'timeout.com',
]
// Government, education, research, associations
const BLOCK_TLD = /\.(gov|gov\.au|edu|edu\.au|ac\.uk|org\.au|asn\.au|gov\.uk|int)$/i
const BLOCK_HOST_WORDS = /(csiro|austrade|council|university|tafe|institute|research|association|chamber|federation|alliance|foundation|network\.|awards|expo|magazine|journal|news|blog)/i
const BLOCK_PATH = /(\/news\/|\/blog\/|\/article|\/media-release|\/press-release|\/insights?\/|\/report|\/publications?\/|\/research\/|\/directory\/|\/listing|\/jobs?\/|\/careers?\/|\.pdf$|\/events?\/|\/category\/|\/tag\/)/i
const BLOCK_TITLE = ['award', 'exhibition', 'expo', 'conference', 'summit 20', 'top 10', 'top 20', 'top 50', 'top 100', 'best ', 'exhibitor', 'industry report', 'market report', 'market size', 'statistics', 'how to', 'what is', 'guide to', 'list of', 'largest ', 'biggest ', 'leading companies', 'companies in', 'manufacturers in', 'suppliers in', 'directory', 'jobs', 'careers', 'grant', 'funding', 'program', 'strategy', 'study', 'survey', 'review of', 'news', 'insights', 'trends', 'near me', '(pdf)']

const EXCLUDE_OPS = '-site:gov.au -site:edu.au -site:org.au -site:asn.au -filetype:pdf -jobs -careers -news -report -directory'

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase() } catch (e) { return '' } }

export function ruleCheck({ link, title }) {
  const host = hostOf(link)
  if (!host) return 'no website'
  if (BLOCK_DOMAINS.some(d => host.includes(d))) return 'directory, media or social site'
  if (BLOCK_TLD.test(host)) return 'government, education or association site'
  if (BLOCK_HOST_WORDS.test(host.split('.')[0])) return 'research, council or media site'
  let path = ''
  try { path = new URL(link).pathname } catch (e) {}
  if (BLOCK_PATH.test(path)) return 'article, report or listing page'
  const t = String(title || '').toLowerCase()
  if (BLOCK_TITLE.some(w => t.includes(w))) return 'article or list, not a company'
  return null
}

const cleanName = (title) => String(title || '').replace(/\s*[-|–:·]\s.*$/, '').replace(/^(home|welcome)\s*[-|:]?\s*/i, '').trim()

// Ask the fast model which results are real businesses matching the search
async function aiVerify(candidates, cat, loc, profile) {
  const list = candidates.map((c, i) => `${i}. ${c.name} | ${hostOf(c.website) || 'no site'} | ${c.type || ''} | ${(c.description || '').slice(0, 160)}`).join('\n')
  const system = `You screen search results for a B2B sales rep${profile?.whatYouSell ? ' who sells ' + profile.whatYouSell : ''}.
The rep searched for: "${cat}" in ${loc}.
For each numbered result decide if it is an actual operating business that IS what was searched for (e.g. for "ready meals manufacturers": a company that makes ready meals).
Reject: government bodies, councils, universities, research/CSIRO, industry associations, media/news/blogs, directories/lists, recruiters, consultants, marketplaces, and businesses of the wrong type (e.g. cafés, restaurants, retail shops or meal-delivery apps when the search is for manufacturers; distributors when the search is for manufacturers unless they also manufacture). Reject businesses clearly outside ${loc}.
Return ONLY a JSON array, one item per result:
[{"i":0,"keep":true,"name":"clean company name","what":"what they do in 8 words","why":"short reason if rejected"}]`
  const raw = await callAI(system, [{ role: 'user', content: list }], 1600, false, 'claude-haiku-4-5')
  const parsed = extractJSON(raw)
  return Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.results) ? parsed.results : null)
}

export async function findProspects(cat, loc, { profile, onStatus } = {}) {
  const status = onStatus || (() => {})
  const core = cat.replace(/\b(companies|company|businesses|business)\b/gi, '').trim()
  const isMaker = /manufactur|producer|processor|factory|maker|bakery|brewery|winery|abattoir|smallgoods/i.test(core)
  status('Searching Google and Maps…')
  const webQueries = [
    `${core} ${loc} ${EXCLUDE_OPS}`,
    `${core} "Pty Ltd" ${loc} ${EXCLUDE_OPS}`,
    `${core} "about us" ${loc} ${EXCLUDE_OPS}`,
  ]
  const mapsQueries = [`${core} ${loc}`, isMaker ? `${core.replace(/manufacturers?/i, '').trim()} factory ${loc}` : `${core} company ${loc}`]
  const settled = await Promise.allSettled([
    ...webQueries.map(q => serperSearch(q, false, { webOnly: true, num: 10 })),
    ...mapsQueries.map(q => serperMapsSearch(q, 20)),
  ])
  const web = settled.slice(0, webQueries.length).flatMap(r => r.status === 'fulfilled' ? (r.value.organic || []) : [])
  const places = settled.slice(webQueries.length).flatMap(r => r.status === 'fulfilled' ? (r.value.places || []) : [])
  const kg = settled[0].status === 'fulfilled' ? settled[0].value.knowledgeGraph : null

  const seen = new Set()
  const candidates = [], hidden = []
  const add = (c) => {
    const host = hostOf(c.website)
    const key = (host || c.name.toLowerCase())
    if (seen.has(key) || seen.has(c.name.toLowerCase())) return
    seen.add(key); seen.add(c.name.toLowerCase())
    candidates.push(c)
  }

  for (const p of places) {
    if (!p.title) continue
    const reason = p.website ? (() => { const r = ruleCheck({ link: p.website, title: p.title }); return r && !/article|list/.test(r) ? r : null })() : null
    const c = { name: p.title, description: [p.category, p.address].filter(Boolean).join(' · ') + (p.rating ? ` · ${p.rating}★ (${p.ratingCount || p.reviewCount || 0} reviews)` : ''), website: p.website || '', type: p.category || '', fromMaps: true, phone: p.phoneNumber || '' }
    if (reason) { hidden.push({ ...c, reason }); continue }
    add(c)
  }
  if (kg && kg.title && kg.website && !ruleCheck({ link: kg.website, title: kg.title })) add({ name: kg.title, description: kg.description || '', website: kg.website, type: kg.type || '' })
  for (const r of web) {
    if (!r.link) continue
    const reason = ruleCheck({ link: r.link, title: r.title })
    const name = cleanName(r.title)
    const c = { name, description: r.snippet || '', website: 'https://' + hostOf(r.link), type: '' }
    if (reason) { hidden.push({ ...c, reason }); continue }
    if (name.length < 2 || name.length > 70) continue
    add(c)
  }

  // AI check of what's left (fast model; skipped gracefully if it fails)
  let kept = candidates
  const toCheck = candidates.slice(0, 45)
  if (toCheck.length) {
    status(`Checking ${toCheck.length} results are real ${core}…`)
    try {
      const verdicts = await aiVerify(toCheck, core, loc, profile)
      if (verdicts && verdicts.length) {
        const byI = new Map(verdicts.map(v => [Number(v.i), v]))
        kept = []
        toCheck.forEach((c, i) => {
          const v = byI.get(i)
          if (!v || v.keep) kept.push({ ...c, name: (v && v.name) || c.name, what: v && v.what, verified: !!v })
          else hidden.push({ ...c, reason: v.why || 'not a matching business' })
        })
        kept.push(...candidates.slice(45))
      }
    } catch (e) { /* keep rule-filtered results */ }
  }
  // Same junk page often comes back from several searches — list it once
  const seenHidden = new Set()
  const uniqueHidden = hidden.filter(h => {
    const k = hostOf(h.website) + '|' + h.name.toLowerCase()
    if (seenHidden.has(k) || kept.some(c => c.name.toLowerCase() === h.name.toLowerCase())) return false
    seenHidden.add(k); return true
  })
  return { results: kept, hidden: uniqueHidden }
}
