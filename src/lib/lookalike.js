// Lookalike scoring: how closely a prospect resembles the deals you have actually won.
// No AI call and no cost — it compares industry, products, location and size words.
const STOP = new Set('the and for with from that this into your our their are was were has have had not but all any can will per pty ltd limited group australia australian company companies co inc services service solutions'.split(' '))
const STATES = ['wa', 'sa', 'nsw', 'vic', 'qld', 'tas', 'nt', 'act']
const STATE_NAMES = { 'western australia': 'wa', 'south australia': 'sa', 'new south wales': 'nsw', victoria: 'vic', queensland: 'qld', tasmania: 'tas', 'northern territory': 'nt' }

const words = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(w => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w))
const stateOf = (t) => {
  const s = String(t || '').toLowerCase()
  for (const [k, v] of Object.entries(STATE_NAMES)) if (s.includes(k)) return v
  const m = s.match(/\b(wa|sa|nsw|vic|qld|tas|nt|act)\b/)
  return m ? m[1] : ''
}
const textOf = (a) => [a.industry, a.industry, a.description, a.opportunity, a.type, a.size].join(' ')

// Build the "what my wins look like" profile. Falls back to late-stage deals if there are few wins.
export const buildWinProfile = (accounts = []) => {
  const deals = accounts.filter(a => (a._type || 'account') === 'account')
  let ref = deals.filter(a => a.stage === 'won')
  let basis = 'won deals'
  if (ref.length < 2) { ref = deals.filter(a => ['won', 'closing', 'negotiate'].includes(a.stage)); basis = 'won and late-stage deals' }
  if (ref.length < 2) return null
  const df = new Map()
  for (const a of ref) for (const w of new Set(words(textOf(a)))) df.set(w, (df.get(w) || 0) + 1)
  // keep words shared by at least 2 reference deals, or strongly present
  const terms = [...df.entries()].filter(([, n]) => n >= 2 || ref.length <= 3).sort((a, b) => b[1] - a[1]).slice(0, 40)
  const states = {}
  for (const a of ref) { const s = stateOf(a.location); if (s) states[s] = (states[s] || 0) + 1 }
  return { terms: new Map(terms), states, count: ref.length, basis, names: ref.map(a => a.name).slice(0, 5) }
}

// 0-100 plus the reasons, or null if there is nothing to compare
export const scoreLookalike = (prospect, profile) => {
  if (!profile || !prospect) return null
  const w = new Set(words(textOf(prospect) + ' ' + (prospect.name || '')))
  let hit = 0, total = 0
  const matched = []
  for (const [term, n] of profile.terms) { total += n; if (w.has(term)) { hit += n; matched.push(term) } }
  let score = total ? (hit / total) * 85 : 0
  const st = stateOf(prospect.location || prospect.description || '')
  if (st && profile.states[st]) score += 15
  score = Math.round(Math.min(100, score * 1.6)) // scale: a handful of shared terms is already a strong match
  return { score, matched: matched.slice(0, 4), sameState: !!(st && profile.states[st]) }
}

export const lookalikeStyle = (score) => score >= 70 ? { bg: '#E1F5EE', color: '#0F6E56' } : score >= 40 ? { bg: '#FAEEDA', color: '#BA7517' } : { bg: '#f3f4f6', color: '#6b7280' }
