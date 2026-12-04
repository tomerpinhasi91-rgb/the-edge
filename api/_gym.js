// Sales Gym: realistic buyer role-play with coaching, scoring and progress.
//   turn       — the buyer's next line (+ a coach tip, + a flag if the rep claimed something their docs don't support)
//   model      — the ideal answer to the buyer's last line, grounded in the rep's product documents
//   score      — scorecard for the session; saved so progress can be tracked
//   history    — past sessions with scores
//   objections — objections customers actually raised, pulled from the rep's logged calls and notes
const { integrationsGet, integrationsPut, parseJSON, claude } = require('./_shared')
const { loadAccounts, accountDetail, findAccount, anthropic } = require('./_chat')
const { searchDocs } = require('./_kb')

const PERSONAS = {
  plant: { label: 'Plant manager', brief: 'Runs the site day to day. Cares about uptime, changeover time, operator skill, floor space, and not disrupting production during install.' },
  engineer: { label: 'Maintenance engineer', brief: 'Keeps the lines running. Cares about reliability, spare parts on the shelf, PLC/HMI compatibility, service response time, and how hard the machine is to fix.' },
  procurement: { label: 'Procurement', brief: 'Buys to a budget. Cares about price, payment terms, warranty, lead time, comparing three quotes, and supplier risk.' },
  owner: { label: 'Owner / MD', brief: 'Owns the business. Cares about payback, cash flow, growth plans, retailer demands, and trusting the supplier personally.' },
  cfo: { label: 'CFO / finance', brief: 'Signs off capex. Cares about ROI, payback months, financing or leasing, total cost of ownership, and hard numbers.' },
  ops: { label: 'Operations manager', brief: 'Owns output targets. Cares about throughput, labour savings, OEE, product waste, and hitting retailer volumes.' },
}

const DIFFICULTY = {
  friendly: 'Friendly: open and reasonable. Raises the objection but accepts a decent answer and helps the conversation along.',
  realistic: 'Realistic: busy and a bit sceptical. Needs a specific, credible answer before moving on. Pushes back once or twice.',
  tough: 'Tough: impatient and hard to win. Interrupts, gives short answers, goes quiet, may mention a bad experience with an equipment supplier, and only softens for strong value backed by specifics.',
}

const SCENARIOS = {
  objection: (s) => `Objection drill. Open by raising this objection: "${s.objection || 'Your price is too high'}".`,
  cold_call: () => 'Cold call. You are first the gatekeeper/receptionist, who screens the call. If the rep earns it, put them through to the decision-maker, then continue as that person.',
  discovery: () => 'Discovery meeting. You agreed to a first meeting. Answer questions honestly but only share pain points, volumes, budget and timing if the rep asks good open questions. Do not volunteer information.',
  follow_up: () => 'Quote follow-up. The rep sent a quote 3 weeks ago and you have gone quiet (another supplier is also quoting and the project slipped). Be vague at first.',
  negotiation: () => 'Price negotiation. You like the solution but want 10-15% off, better payment terms and a shorter lead time. Push for concessions; reward the rep for trading rather than giving discounts away.',
  closing: () => "Asking for the order. You're close to deciding but hesitant. Raise one or two last concerns. Only commit if the rep clearly asks for the business and agrees a concrete next step.",
}
const SCENARIO_LABEL = { objection: 'Objection drill', cold_call: 'Cold call', discovery: 'Discovery meeting', follow_up: 'Quote follow-up', negotiation: 'Negotiation', closing: 'Asking for the order' }

// The rep's chosen coaching method (e.g. a favourite sales coach's principles), applied by the coach and the scorecard
const methodBrief = (setup) => {
  const m = setup.method
  if (!m || !m.text) return ''
  return `\nCOACHING METHOD — "${m.name || 'My method'}". Coach and score STRICTLY by these principles (they may be in Hebrew; apply them, but always reply in English unless the rep writes in Hebrew):\n${String(m.text).slice(0, 4000)}\n`
}

const COMPETITORS = 'Multivac, Ishida, Ulma, Proseal, Sealpac, ILAPAK, Bosch/Syntegon, Yamato'

function setupBrief(setup, acc) {
  const p = PERSONAS[setup.persona] || PERSONAS.plant
  const contact = acc && setup.contact ? (acc.contacts || []).find(c => c.name === setup.contact) : null
  return [
    `BUYER ROLE: ${contact ? contact.name + ', ' + (contact.title || p.label) : p.label}. ${p.brief}`,
    `DIFFICULTY: ${DIFFICULTY[setup.difficulty] || DIFFICULTY.realistic}`,
    `SCENARIO: ${(SCENARIOS[setup.scenario] || SCENARIOS.objection)(setup)}`,
    acc ? `THIS IS A REHEARSAL FOR A REAL ACCOUNT. Play this company exactly, using these real details (do not invent contradicting facts): ${JSON.stringify({ company: acc.name, industry: acc.industry, location: acc.location, stage: acc.stage, opportunity: acc.opportunity, dealValue: acc.dealValue, competitors: acc.competitors, timeline: acc.timeline, recentSignals: acc.signals.slice(-4).map(s => s.title), recentActivities: acc.activities.slice(0, 5).map(a => a.title + (a.notes ? ': ' + a.notes.slice(0, 160) : '')), notes: (acc.notes || '').slice(0, 600) })}`
      : 'Play a realistic Australian food manufacturer (invent a plausible name, products and volumes, and keep them consistent).',
    `Realistic competitors the buyer may mention: ${COMPETITORS}.`,
  ].join('\n')
}

async function docsFor(userId, text) {
  try {
    const r = await searchDocs(userId, text, 4)
    return r.results.map(x => `[${x.document}] ${x.text.slice(0, 700)}`).join('\n---\n')
  } catch (e) { return '' }
}

const transcript = (messages) => (messages || []).map(m => (m.role === 'user' ? 'REP: ' : 'BUYER: ') + (typeof m.content === 'string' ? m.content : '')).join('\n')

async function loadContext(userId, setup) {
  let acc = null
  if (setup.account) {
    const accounts = await loadAccounts(userId)
    const a = findAccount(accounts, setup.account)
    if (a) acc = accountDetail(a)
  }
  return acc
}

// ── turn ─────────────────────────────────────────────────────────
async function turn({ userId, setup = {}, messages = [], repContext = '' }) {
  const acc = await loadContext(userId, setup)
  const lastRep = [...messages].reverse().find(m => m.role === 'user')
  const docs = await docsFor(userId, [lastRep && lastRep.content, setup.objection, acc && acc.opportunity, 'specifications speed'].filter(Boolean).join(' '))
  const coachEach = setup.coaching !== 'end'
  const system = `You are running a sales role-play for a B2B packaging-equipment sales rep. You play the BUYER and, separately, a COACH.

THE REP: ${repContext || 'Sales rep selling packaging automation (tray sealers, flow wrappers, VFFS, weighers, case packers) to food manufacturers in Australia.'}

${setupBrief(setup, acc)}

THE REP'S OWN PRODUCT DOCUMENTS (the only source of truth for specs, speeds, prices, options):
${docs || '(none uploaded — the coach should remind the rep not to quote specific specs without checking)'}

Rules for the BUYER:
- Stay in character. Natural spoken Australian English, 1-3 sentences. No stage directions.
- React to what the rep actually said. Reward specific value, good questions and listening; push back on vague claims, features without benefits, or pressure.
- Raise realistic objections for this role and difficulty. Mention a named competitor when it fits.
- If the conversation reaches a natural end (agreed next step, or the buyer ends it), set "ended": true.

${methodBrief(setup)}
Rules for the COACH (${coachEach ? 'give a tip on every rep turn' : 'stay silent until the end — return coach as null'}):${setup.method && setup.method.text ? ' Judge the rep against the coaching method above and name the principle you are applying.' : ''}
- One or two short lines: what worked, what to fix, and a better phrasing to try.
- If the rep stated a spec, speed, price, lead time or capability that is NOT supported by the product documents above, put it in "flag" (e.g. "You said 60 packs/min — the TS-400 brochure says up to 40").

Return ONLY JSON: {"buyer":"...","coach":"..." or null,"flag":"..." or null,"ended":false}
${messages.length ? '' : 'This is the opening: the buyer speaks first (no coach tip).'}`
  const convo = messages.length ? [{ role: 'user', content: 'Conversation so far:\n' + transcript(messages) + '\n\nReply as the buyer to the rep\'s last line.' }] : [{ role: 'user', content: 'Open the scene as the buyer.' }]
  const d = await anthropic({ max_tokens: 700, system, messages: convo })
  const raw = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('')
  const j = parseJSON(raw, false) || { buyer: raw.replace(/^BUYER:\s*/i, '').trim() }
  return { buyer: String(j.buyer || '').trim(), coach: coachEach ? (j.coach || null) : null, flag: j.flag || null, ended: !!j.ended, usage: d.usage }
}

// ── model answer ─────────────────────────────────────────────────
async function modelAnswer({ userId, setup = {}, messages = [], repContext = '' }) {
  const acc = await loadContext(userId, setup)
  const lastBuyer = [...messages].reverse().find(m => m.role === 'assistant')
  const docs = await docsFor(userId, (lastBuyer && lastBuyer.content) + ' ' + (acc ? acc.opportunity || '' : ''))
  const system = `You are an expert B2B equipment sales coach. Write the ideal thing for the rep to say next, out loud, in reply to the buyer's last line.
THE REP: ${repContext || 'packaging automation sales rep, Australia'}
${setupBrief(setup, acc)}
PRODUCT DOCUMENTS (only use specs/prices from here; if none, don't invent numbers):
${docs || '(none)'}
${methodBrief(setup)}${setup.method && setup.method.text ? 'Follow the coaching method above, and in "why" name the principle used.\n' : ''}Make it natural and spoken, 2-4 sentences: acknowledge, ask or reframe, add specific value, and move to a next step where it fits. Then one line starting "Why it works:" explaining the technique.
Return ONLY JSON: {"answer":"...","why":"..."}`
  const d = await anthropic({ max_tokens: 500, system, messages: [{ role: 'user', content: transcript(messages) }] })
  const raw = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('')
  const j = parseJSON(raw, false) || { answer: raw }
  return { answer: j.answer || '', why: j.why || '' }
}

// ── scorecard + saved session ────────────────────────────────────
const CATS = ['listening', 'questioning', 'value', 'objection_handling', 'next_step']
async function score({ userId, setup = {}, messages = [], repContext = '' }) {
  const acc = await loadContext(userId, setup)
  const system = `You are a demanding but fair B2B sales coach. Score this role-play.
THE REP: ${repContext || 'packaging automation sales rep'}
${setupBrief(setup, acc)}
${methodBrief(setup)}${setup.method && setup.method.text ? 'Also score "method_fit" 1-10: how well the rep applied the coaching method above, and base the improvements on its principles.\n' : ''}Score each 1-10: listening (acknowledged and used what the buyer said), questioning (open, purposeful questions), value (specific outcomes in the buyer's terms, not features), objection_handling (clarified, reframed, evidenced), next_step (asked for and secured a concrete next step).
Return ONLY JSON:
{"overall":7,"scores":{"listening":7,"questioning":6,"value":7,"objection_handling":7,"next_step":5},"summary":"one sentence","strengths":["...","..."],"improve":["specific fix with a better line to say","...","..."],"best_moment":"quote the rep's best line","weakest_area":"one of: ${CATS.join(', ')}","next_drill":{"scenario":"${Object.keys(SCENARIOS).join('|')}","persona":"${Object.keys(PERSONAS).join('|')}","difficulty":"friendly|realistic|tough","objection":"if scenario is objection, the objection to practise","why":"one line"}}`
  const d = await anthropic({ max_tokens: 900, system, messages: [{ role: 'user', content: transcript(messages) || '(the rep said nothing)' }] })
  const raw = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('')
  const card = parseJSON(raw, false)
  if (!card || !card.scores) throw new Error('Could not score this session — try again')
  const id = 'gym_' + Date.now().toString(36)
  const session = {
    date: new Date().toISOString(),
    setup: { persona: setup.persona, difficulty: setup.difficulty, scenario: setup.scenario, objection: setup.objection, account: acc ? acc.name : '', contact: setup.contact || '', method: setup.method && setup.method.name || '' },
    label: (SCENARIO_LABEL[setup.scenario] || 'Practice') + (setup.objection && setup.scenario === 'objection' ? ': ' + setup.objection : '') + (acc ? ' · ' + acc.name : ''),
    card,
    turns: messages.filter(m => m.role === 'user').length,
    transcript: messages.slice(-30).map(m => ({ role: m.role, content: String(m.content || '').slice(0, 600) })),
  }
  await integrationsPut(userId, 'gym', id, session)
  return { id, ...session }
}

async function history(userId) {
  const rows = await integrationsGet(userId, 'gym')
  return rows.filter(r => r.key.startsWith('gym_')).map(r => ({ id: r.key, date: r.data.date, label: r.data.label, setup: r.data.setup, card: r.data.card, turns: r.data.turns }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
}

async function sessionDetail(userId, id) {
  const rows = await integrationsGet(userId, 'gym')
  const r = rows.find(x => x.key === id)
  return r ? { id, ...r.data } : null
}

// ── objection library from real calls ────────────────────────────
async function objections(userId, { refresh = false } = {}) {
  const rows = await integrationsGet(userId, 'gym')
  const cached = rows.find(r => r.key === 'objections')
  if (cached && !refresh && Date.now() - Date.parse(cached.data.updatedAt || 0) < 24 * 3600 * 1000) return cached.data
  const accounts = await loadAccounts(userId)
  const since = Date.now() - 180 * 86400000
  const lines = []
  for (const a of accounts) {
    for (const act of (a.activities || [])) {
      if (!act.notes && !act.title) continue
      if (act.date && Date.parse(act.date) < since) continue
      lines.push(`[${a.name} · ${act.date || ''}] ${act.title || ''}: ${String(act.notes || '').slice(0, 300)}`)
    }
    if (a.notes) lines.push(`[${a.name} · notes] ${String(a.notes).slice(0, 500)}`)
    for (const s of (a.coach_sessions || []).slice(-3)) lines.push(`[${a.name} · coach] ${String(s.prompt || '').slice(0, 200)}`)
  }
  let items = []
  if (lines.length) {
    const raw = await claude(`From a sales rep's call logs and notes, list the objections and concerns CUSTOMERS raised (not the rep's own tasks).
Group similar ones. Return ONLY a JSON array, most frequent first, max 15:
[{"objection":"short, in the customer's words","category":"price|competitor|timing|authority|need|risk|technical|service","count":2,"accounts":["Company"],"last_date":"YYYY-MM-DD or empty"}]
If none are clearly objections, return [].`, lines.slice(0, 160).join('\n'), { maxTokens: 1500 })
    items = (parseJSON(raw, true) || []).filter(o => o && o.objection)
  }
  const data = { items, updatedAt: new Date().toISOString(), sourceCount: lines.length }
  await integrationsPut(userId, 'gym', 'objections', data)
  return data
}

// Saved coaching methods (synced across devices)
async function getMethods(userId) {
  const rows = await integrationsGet(userId, 'gym')
  const r = rows.find(x => x.key === 'methods')
  return (r && r.data && r.data.items) || []
}
async function saveMethods(userId, items) {
  const clean = (items || []).filter(m => m && m.name && m.text).slice(0, 10).map(m => ({ id: m.id || 'm_' + Date.now().toString(36), name: String(m.name).slice(0, 60), text: String(m.text).slice(0, 6000) }))
  await integrationsPut(userId, 'gym', 'methods', { items: clean, updatedAt: new Date().toISOString() })
  return clean
}

module.exports = { getMethods, saveMethods, turn, modelAnswer, score, history, sessionDetail, objections, PERSONAS, SCENARIO_LABEL }
