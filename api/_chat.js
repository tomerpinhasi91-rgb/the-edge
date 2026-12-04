// The Edge Assistant — a chat that knows the rep's pipeline, can look things up, and suggests
// changes (log a call, set a reminder, move a stage...) that the rep confirms in the app.
// The server never changes accounts itself: actions go back to the browser for a Confirm tap.
const { request, serper, sbGet, integrationsGet, integrationsPut, integrationsDelete } = require('./_shared')
const { searchDocs } = require('./_kb')
const APP_GUIDE = require('./_appguide')

const MODELS = () => [process.env.ANTHROPIC_MODEL, 'claude-sonnet-5-5', 'claude-haiku-4-5'].filter(Boolean)
const MAX_STEPS = 6
const STAGES = ['qualify', 'proposal', 'negotiate', 'closing', 'won', 'lost']

async function anthropic(body) {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new Error('ANTHROPIC_API_KEY not configured')
  let last = null
  for (const model of MODELS()) {
    last = await request('api.anthropic.com', '/v1/messages', {
      method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: { ...body, model }, timeoutMs: 50000
    })
    if (last.status !== 404) break
  }
  if (!last.ok) throw new Error('AI ' + last.status + ': ' + ((last.data && last.data.error && last.data.error.message) || '').slice(0, 200))
  return last.data
}

// ── Dates (Perth) ────────────────────────────────────────────────
const perthToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Perth' })
const weekday = () => new Date().toLocaleDateString('en-AU', { timeZone: 'Australia/Perth', weekday: 'long' })
const daysAgo = (d) => { if (!d) return null; const t = Date.parse(String(d).slice(0, 10)); return isNaN(t) ? null : Math.round((Date.parse(perthToday()) - t) / 86400000) }

// ── Pipeline ─────────────────────────────────────────────────────
async function loadAccounts(userId) {
  const r = await sbGet('/rest/v1/accounts?select=id,data,updated_at&order=updated_at.desc&limit=500&user_id=eq.' + encodeURIComponent(userId))
  return (r.ok && Array.isArray(r.data) ? r.data : []).map(x => ({ ...(x.data || {}), _type: (x.data && x.data._type) || 'account' })).filter(a => a.name)
}

const lastActivity = (a) => (a.activities || []).map(x => x.date).filter(Boolean).sort().pop() || null

function pipelineIndex(accounts) {
  const lines = accounts.slice(0, 80).map(a => {
    const last = lastActivity(a)
    const ago = daysAgo(last)
    const urgent = (a.signals || []).filter(s => s.priority === 'urgent').length
    const nextRem = (a.reminders || []).filter(r => !r.completed && r.date).map(r => r.date).sort()[0]
    return [
      `[${a.id}] ${a.name}`,
      a._type === 'lead' ? 'LEAD' + (a.score ? ` score ${a.score}` : '') : `DEAL ${a.stage || 'qualify'}`,
      a.dealValue ? '$' + Number(String(a.dealValue).replace(/[^0-9.]/g, '') || 0).toLocaleString('en-AU') : '',
      a.location || '',
      last ? `last activity ${last} (${ago}d ago)` : 'no activity logged',
      (a.signals || []).length ? `${(a.signals || []).length} signals${urgent ? ` (${urgent} urgent)` : ''}` : '',
      nextRem ? `next reminder ${nextRem}` : '',
      (a.contacts || []).slice(0, 2).map(c => c.name + (c.title ? ' (' + c.title + ')' : '')).join(', '),
    ].filter(Boolean).join(' · ')
  })
  return lines.join('\n') || '(no accounts yet)'
}

function findAccount(accounts, ref) {
  const q = String(ref || '').toLowerCase().trim()
  if (!q) return null
  return accounts.find(a => String(a.id).toLowerCase() === q)
    || accounts.find(a => a.name.toLowerCase() === q)
    || accounts.find(a => a.name.toLowerCase().includes(q) || q.includes(a.name.toLowerCase()))
    || accounts.find(a => a.name.toLowerCase().split(/\s+/)[0] === q.split(/\s+/)[0])
    || null
}

function accountDetail(a) {
  const trim = (s, n) => String(s || '').slice(0, n)
  return {
    id: a.id, name: a.name, type: a._type === 'lead' ? 'lead' : 'deal', stage: a.stage, risk: a.risk, dealValue: a.dealValue,
    industry: a.industry, location: a.location, website: a.website, opportunity: a.opportunity, timeline: a.timeline,
    nextMeeting: a.nextMeeting, competitors: a.competitors, strategy: trim(a.strategy, 600), description: trim(a.description, 600),
    abn: a.abn, score: a.score, why: trim(a.why, 300),
    contacts: (a.contacts || []).map(c => ({ name: c.name, title: c.title, role: c.role, email: c.email, phone: c.phone, emailStatus: c.emailStatus })),
    signals: (a.signals || []).slice(-8).map(s => ({ priority: s.priority, title: s.title, body: trim(s.body, 300), action: s.action, date: s.date || s.signal_date, source_url: s.source_url })),
    activities: [...(a.activities || [])].sort((x, y) => String(y.date).localeCompare(String(x.date))).slice(0, 10).map(x => ({ date: x.date, type: x.type, title: x.title, notes: trim(x.notes, 400), next: x.next })),
    openReminders: (a.reminders || []).filter(r => !r.completed).map(r => ({ date: r.date, note: r.note, type: r.type })),
    checklist: (a.checklist || []).slice(0, 15).map(c => (c.done ? '[done] ' : '[open] ') + c.text),
    notes: trim(a.notes, 1500),
  }
}

// ── Tools ────────────────────────────────────────────────────────
const TOOLS = [
  {
    name: 'get_account',
    description: "Full details for one of the rep's leads or deals: contacts (with emails/phones), signals, recent activities, open reminders, checklist, notes. Use before answering anything specific about an account.",
    input_schema: { type: 'object', properties: { account: { type: 'string', description: 'Account id from the pipeline list, or the company name' } }, required: ['account'] }
  },
  {
    name: 'web_search',
    description: 'Search Google (Australia) for current news and facts. Use for anything recent: company news, people, industry changes, grants, competitors.',
    input_schema: { type: 'object', properties: { query: { type: 'string' }, news_only: { type: 'boolean', description: 'true for recent news (past month)' } }, required: ['query'] }
  },
  {
    name: 'search_products',
    description: "Search the rep's own uploaded product documents (brochures, spec sheets, price lists). Use for any question about the rep's products: specs, speeds, sizes, options, comparisons.",
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Keywords, e.g. "tray sealer packs per minute MAP"' } }, required: ['query'] }
  },
  {
    name: 'propose_actions',
    description: 'Suggest changes for the rep to confirm with one tap (nothing changes until they confirm). Use whenever the rep asks you to log, note, remind, move, add, save or draft something.',
    input_schema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['log_activity', 'add_reminder', 'update_stage', 'update_deal', 'add_contact', 'add_note', 'save_lead', 'draft_email', 'start_practice'] },
              account: { type: 'string', description: 'Account id or name (for save_lead: the new company name)' },
              summary: { type: 'string', description: 'One short line shown on the confirm button, e.g. "Log call with Peter Nguyen (3 Dec)"' },
              activity_type: { type: 'string', enum: ['call', 'meeting', 'email', 'note', 'demo', 'proposal'] },
              title: { type: 'string' }, notes: { type: 'string' }, next: { type: 'string', description: 'Next step' },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              reminder_type: { type: 'string', enum: ['follow_up', 'call', 'email', 'custom'] },
              stage: { type: 'string', enum: STAGES },
              dealValue: { type: 'string' }, nextMeeting: { type: 'string' }, timeline: { type: 'string' }, risk: { type: 'string', enum: ['low', 'medium', 'high'] },
              name: { type: 'string' }, role: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' },
              industry: { type: 'string' }, location: { type: 'string' }, website: { type: 'string' }, why: { type: 'string' },
              to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' },
              scenario: { type: 'string', enum: ['objection', 'cold_call', 'discovery', 'follow_up', 'negotiation', 'closing'], description: 'start_practice only' },
              persona: { type: 'string', enum: ['plant', 'engineer', 'procurement', 'owner', 'cfo', 'ops'], description: 'start_practice only' },
              difficulty: { type: 'string', enum: ['friendly', 'realistic', 'tough'] }, objection: { type: 'string' }, contact: { type: 'string', description: 'start_practice: contact name to rehearse with' }
            },
            required: ['type', 'account', 'summary']
          }
        }
      },
      required: ['actions']
    }
  }
]

async function runTool(name, input, ctx) {
  if (name === 'get_account') {
    const a = findAccount(ctx.accounts, input.account)
    return a ? accountDetail(a) : { error: 'No account matching "' + input.account + '". Check the pipeline list.' }
  }
  if (name === 'web_search') {
    const [news, web] = await Promise.all([
      serper(input.query, { kind: 'news', num: 6, tbs: input.news_only === false ? undefined : 'qdr:m' }),
      input.news_only ? Promise.resolve([]) : serper(input.query, { kind: 'search', num: 6 })
    ])
    const items = [...news.slice(0, 5).map(n => ({ title: n.title, date: n.date, snippet: n.snippet, url: n.link })), ...web.slice(0, 4).map(r => ({ title: r.title, snippet: r.snippet, url: r.link }))]
    items.forEach(i => ctx.sources.push({ title: i.title, url: i.url }))
    return items.length ? items : { note: 'No results' }
  }
  if (name === 'search_products') {
    const r = await searchDocs(ctx.userId, input.query)
    if (!r.docs) return { note: 'The rep has not uploaded any product documents yet (Profile → Product knowledge). Say so, and answer only from general knowledge, clearly labelled as such.' }
    r.results.forEach(x => { if (!ctx.docsUsed.includes(x.document)) ctx.docsUsed.push(x.document) })
    return r.results.length ? r.results : { note: 'Nothing in the uploaded documents matches. Say you could not find it in their documents.' }
  }
  if (name === 'propose_actions') {
    const valid = []
    for (const act of (input.actions || []).slice(0, 6)) {
      if (act.type === 'save_lead') { valid.push({ ...act, accountName: act.name || act.account }); continue }
      const a = findAccount(ctx.accounts, act.account)
      if (!a && act.type !== 'draft_email' && act.type !== 'start_practice') { valid.push({ ...act, error: 'No account matching "' + act.account + '"' }); continue }
      valid.push({ ...act, accountId: a ? a.id : null, accountName: a ? a.name : act.account })
    }
    valid.forEach((v, i) => ctx.actions.push({ ...v, _id: Date.now().toString(36) + i }))
    const bad = valid.filter(v => v.error)
    return { shown_to_rep: valid.length - bad.length, problems: bad.map(b => b.error), note: 'Not applied yet — the rep taps Confirm in the app.' }
  }
  return { error: 'Unknown tool' }
}

// ── Prompts ──────────────────────────────────────────────────────
function systemPrompt(ctx) {
  return `You are the Edge Assistant inside "the edge", a sales intelligence app. You work for the rep like a sharp sales operations partner: practical, direct, Australian English, no fluff.

TODAY: ${weekday()} ${perthToday()} (Perth time). Resolve "tomorrow", "Friday", "next week" into exact YYYY-MM-DD dates.

ABOUT THE REP:
${ctx.repContext || '(profile not filled in)'}

THE REP'S PIPELINE (one line per account; ids in brackets):
${pipelineIndex(ctx.accounts)}

HOW TO WORK:
- For anything about a specific account, call get_account first. Never invent contacts, numbers, dates or history.
- For current events or anything you're not sure is still true, use web_search and mention the source.
- For questions about the rep's own products, use search_products and name the document you used. If nothing is found, say so.
- When the rep asks you to do something (log a call, add a note, set a reminder, move a stage, add a contact, save a lead, write an email), call propose_actions. Then tell them briefly what you've prepared and to tap Confirm. Never say it is done.
- When logging from a voice-style debrief, pull out: who they spoke to, what was discussed, decisions, objections, next step and date. Suggest a reminder for the next step when there is one.
- For "what should I focus on", rank by urgency: urgent signals, deals in proposal/negotiate/closing gone quiet, overdue reminders, high-value deals.
- Emails: use draft_email with a clear subject; sign off with the rep's first name.
- "Practise / rehearse my meeting with X" or "practise an objection": call get_account if an account is named, then propose start_practice with the account, the contact, the best scenario, the persona that matches the contact's role, and the objection if one was mentioned or appears in recent notes. This opens the Sales Gym.
- Keep answers short and scannable on a phone: a sentence or two, or a few bullets. No markdown headings or tables.
- If a photo is attached (a product, pack or brand), identify the company and what it means for selling to them.

APP HELP (for "how do I..." questions):
${APP_GUIDE}`
}

function practicePrompt(ctx, practice) {
  const a = practice.account ? findAccount(ctx.accounts, practice.account) : null
  const acc = a ? accountDetail(a) : null
  return `You are running an objection-handling practice session for a sales rep. Play the BUYER, then coach.

THE REP: ${ctx.repContext || 'a B2B equipment sales rep'}
SCENARIO / OBJECTION: ${practice.scenario}
${acc ? `THE BUYER'S COMPANY (use these real details): ${JSON.stringify({ name: acc.name, industry: acc.industry, stage: acc.stage, competitors: acc.competitors, contacts: acc.contacts.slice(0, 3), signals: acc.signals.slice(0, 4) })}` : 'Invent a realistic Australian food manufacturer as the buyer.'}

FORMAT every reply exactly like this:
BUYER: <what the buyer says — realistic, a bit tough, 1-3 sentences. Push back again if the rep's answer was weak.>
COACH: <1-2 short lines: what worked, what to improve, and a better phrasing to try.>

Your first message opens the scene: the buyer raises the objection (no COACH line on the first message). Stay in character as the buyer. After 5 rounds, or if the rep says "end", give a short scorecard (out of 10) with 3 takeaways instead.`
}

// ── History (synced across devices; private table) ──────────────
const HISTORY_MAX = 40
const textOnly = (m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : (m.content || []).map(b => b.type === 'text' ? b.text : b.type === 'image' ? '[photo]' : '').join(' ').trim() })
async function loadHistory(userId) {
  const rows = await integrationsGet(userId, 'chat')
  const r = rows.find(x => x.key === 'main')
  return (r && r.data && r.data.messages) || []
}
async function saveHistory(userId, messages) {
  const trimmed = messages.slice(-HISTORY_MAX)
  return integrationsPut(userId, 'chat', 'main', { messages: trimmed, updatedAt: new Date().toISOString() })
}
const clearHistory = (userId) => integrationsDelete(userId, 'chat', 'main')

// ── Main turn ────────────────────────────────────────────────────
async function chatTurn({ userId, messages, repContext, mode, practice }) {
  const accounts = await loadAccounts(userId)
  const ctx = { userId, accounts, repContext: String(repContext || '').slice(0, 3000), actions: [], sources: [], docsUsed: [] }
  const convo = (messages || []).slice(-20).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })).filter(m => m.content && (typeof m.content !== 'string' || m.content.trim()))
  // The API needs the conversation to start with the user
  while (convo.length && convo[0].role !== 'user') convo.shift()

  if (mode === 'practice') {
    const start = convo.length ? convo : [{ role: 'user', content: 'Start the practice.' }]
    const d = await anthropic({ max_tokens: 700, system: practicePrompt(ctx, practice || {}), messages: start })
    return { reply: (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim(), actions: [], sources: [], usage: d.usage }
  }

  const deadline = Date.now() + 48000
  const usage = { input_tokens: 0, output_tokens: 0 }
  let reply = ''
  for (let step = 0; step < MAX_STEPS; step++) {
    const d = await anthropic({ max_tokens: 2000, system: systemPrompt(ctx), tools: TOOLS, messages: convo })
    usage.input_tokens += (d.usage && d.usage.input_tokens) || 0
    usage.output_tokens += (d.usage && d.usage.output_tokens) || 0
    const text = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim()
    const calls = (d.content || []).filter(b => b.type === 'tool_use')
    if (d.stop_reason !== 'tool_use' || !calls.length || Date.now() > deadline) { reply = text; break }
    convo.push({ role: 'assistant', content: d.content })
    const results = await Promise.all(calls.map(async (c) => {
      let out
      try { out = await runTool(c.name, c.input || {}, ctx) } catch (e) { out = { error: e.message } }
      return { type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(out).slice(0, 12000) }
    }))
    convo.push({ role: 'user', content: results })
    reply = text
  }
  if (!reply) reply = ctx.actions.length ? "I've prepared that — tap Confirm below." : "Sorry, I couldn't finish that. Try asking again in a moment."

  const seen = new Set()
  const sources = ctx.sources.filter(s => s.url && !seen.has(s.url) && seen.add(s.url)).slice(0, 5)
  return { reply, actions: ctx.actions, sources, docsUsed: ctx.docsUsed, usage }
}

module.exports = { chatTurn, loadHistory, saveHistory, clearHistory, textOnly, findAccount, pipelineIndex, systemPrompt, TOOLS, loadAccounts, accountDetail, anthropic }
